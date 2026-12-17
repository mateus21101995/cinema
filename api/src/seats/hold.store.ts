import { Injectable } from '@nestjs/common';
import { RedisService } from '../infra/redis.service.js';

// Chaves:
//   hold:{sessionId}:{seatId}        -> holdId (um por lugar)
//   holdmeta:{holdId}                -> JSON { sessionId, deviceId, seatIds }
//   holdowner:{sessionId}:{deviceId} -> holdId (RN-13)
// Todas expiram no mesmo instante.

export interface Hold {
  id: string;
  sessionId: string;
  deviceId: string;
  seatIds: string[];
  expiresAt: Date;
}

// Reserva todos os lugares ou nenhum (RN-11) e substitui a reserva anterior do
// mesmo dispositivo (RN-13), tudo no mesmo passo.
const ACQUIRE = `
local session, device, hold, expires = ARGV[1], ARGV[2], ARGV[3], ARGV[4]
local seats = cjson.decode(ARGV[5])
local ownerKey = 'holdowner:' .. session .. ':' .. device
local previous = redis.call('GET', ownerKey)
for _, seat in ipairs(seats) do
  local v = redis.call('GET', 'hold:' .. session .. ':' .. seat)
  if v and v ~= previous then return {0, seat} end
end
local released = {}
if previous then
  local meta = redis.call('GET', 'holdmeta:' .. previous)
  if meta then
    for _, seat in ipairs(cjson.decode(meta).seatIds) do
      local key = 'hold:' .. session .. ':' .. seat
      if redis.call('GET', key) == previous then
        redis.call('DEL', key)
        released[#released + 1] = seat
      end
    end
    redis.call('DEL', 'holdmeta:' .. previous)
  end
end
for _, seat in ipairs(seats) do
  redis.call('SET', 'hold:' .. session .. ':' .. seat, hold, 'PXAT', expires)
end
redis.call('SET', 'holdmeta:' .. hold, ARGV[6], 'PXAT', expires)
redis.call('SET', ownerKey, hold, 'PXAT', expires)
return {1, unpack(released)}
`;

// Prolonga a reserva, só se ainda tiver todos os lugares. Nunca a encurta.
const EXTEND = `
local raw = redis.call('GET', 'holdmeta:' .. ARGV[1])
if not raw then return 0 end
local meta = cjson.decode(raw)
for _, seat in ipairs(meta.seatIds) do
  if redis.call('GET', 'hold:' .. meta.sessionId .. ':' .. seat) ~= ARGV[1] then return 0 end
end
for _, seat in ipairs(meta.seatIds) do
  redis.call('PEXPIREAT', 'hold:' .. meta.sessionId .. ':' .. seat, ARGV[2], 'GT')
end
redis.call('PEXPIREAT', 'holdmeta:' .. ARGV[1], ARGV[2], 'GT')
local ownerKey = 'holdowner:' .. meta.sessionId .. ':' .. meta.deviceId
if redis.call('GET', ownerKey) == ARGV[1] then redis.call('PEXPIREAT', ownerKey, ARGV[2], 'GT') end
return 1
`;

// Na confirmação do pagamento: garante os lugares para esta reserva, mesmo que já
// tenha expirado, desde que ninguém os tenha entretanto (RN-33).
const CLAIM = `
for _, key in ipairs(KEYS) do
  local v = redis.call('GET', key)
  if v and v ~= ARGV[1] then return 0 end
end
for _, key in ipairs(KEYS) do
  local ttl = redis.call('PTTL', key)
  if ttl < 60000 then redis.call('SET', key, ARGV[1], 'PX', 60000) end
end
return 1
`;

const RELEASE = `
local released = {}
for i, key in ipairs(KEYS) do
  if redis.call('GET', key) == ARGV[1] then
    redis.call('DEL', key)
    released[#released + 1] = i
  end
end
local raw = redis.call('GET', 'holdmeta:' .. ARGV[1])
if raw then
  local meta = cjson.decode(raw)
  local ownerKey = 'holdowner:' .. meta.sessionId .. ':' .. meta.deviceId
  if redis.call('GET', ownerKey) == ARGV[1] then redis.call('DEL', ownerKey) end
  redis.call('DEL', 'holdmeta:' .. ARGV[1])
end
return released
`;

const seatKeys = (sessionId: string, seatIds: string[]) =>
  seatIds.map((seat) => `hold:${sessionId}:${seat}`);

@Injectable()
export class HoldStore {
  constructor(private readonly redis: RedisService) {}

  /** Devolve os lugares libertados da reserva anterior, ou o lugar que já estava ocupado. */
  async acquire(hold: Hold): Promise<{ released: string[] } | { takenSeatId: string }> {
    const { id, sessionId, deviceId, seatIds } = hold;
    const [ok, ...rest] = (await this.redis.client.eval(
      ACQUIRE,
      0,
      sessionId,
      deviceId,
      id,
      hold.expiresAt.getTime(),
      JSON.stringify(seatIds),
      JSON.stringify({ sessionId, deviceId, seatIds }),
    )) as [number, ...string[]];
    return ok ? { released: rest.filter((s) => !seatIds.includes(s)) } : { takenSeatId: rest[0] };
  }

  async get(holdId: string): Promise<Hold | null> {
    const key = `holdmeta:${holdId}`;
    const [[, raw], [, expires]] = (await this.redis.client.multi().get(key).pexpiretime(key).exec())!;
    if (!raw) return null;
    const meta = JSON.parse(raw as string) as Omit<Hold, 'id' | 'expiresAt'>;
    return { id: holdId, ...meta, expiresAt: new Date(expires as number) };
  }

  async findByDevice(sessionId: string, deviceId: string): Promise<Hold | null> {
    const id = await this.redis.client.get(`holdowner:${sessionId}:${deviceId}`);
    return id ? this.get(id) : null;
  }

  async extend(holdId: string, until: Date): Promise<boolean> {
    return (await this.redis.client.eval(EXTEND, 0, holdId, until.getTime())) === 1;
  }

  async claim(holdId: string, sessionId: string, seatIds: string[]): Promise<boolean> {
    const keys = seatKeys(sessionId, seatIds);
    return (await this.redis.client.eval(CLAIM, keys.length, ...keys, holdId)) === 1;
  }

  async release(holdId: string, sessionId: string, seatIds: string[]): Promise<string[]> {
    const keys = seatKeys(sessionId, seatIds);
    const indexes = (await this.redis.client.eval(RELEASE, keys.length, ...keys, holdId)) as number[];
    return indexes.map((i) => seatIds[i - 1]);
  }

  /** Reservas em modo reserva deixam de contar como "a reserva activa" do dispositivo. */
  async detachOwner(hold: Hold) {
    await this.redis.client.del(`holdowner:${hold.sessionId}:${hold.deviceId}`);
  }

  /** Lugares reservados neste momento, de entre os indicados. */
  async heldSeats(sessionId: string, seatIds: string[]): Promise<Map<string, string>> {
    if (!seatIds.length) return new Map();
    const values = await this.redis.client.mget(seatKeys(sessionId, seatIds));
    return new Map(seatIds.flatMap((id, i) => (values[i] ? [[id, values[i]]] : [])));
  }
}
