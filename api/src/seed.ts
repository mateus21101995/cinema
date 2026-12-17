import { PrismaClient, type Format, type Prisma, type Role, type SeatKind } from '@prisma/client';
import { hashSecret } from './auth/password.js';
import { DAY_MS, fromLuanda, luandaDay, MINUTE_MS } from './common/luanda.js';

// Dados de exemplo. Pode correr em cada arranque: só cria o que falta.
const CLEANING_MIN = 20; // RN-02
const SLOTS = ['13:45', '16:30', '19:15', '22:00'];
const DAYS = 8;

const CINEMAS = [
  { name: 'Cinema Belas Shopping', address: 'Belas Shopping, Talatona', base: 3500, rooms: ['2D', '2D', '2D', '3D', 'VIP'] },
  { name: 'Cinema Kilamba', address: 'Centralidade do Kilamba', base: 3000, rooms: ['2D', '2D', '3D'] },
  { name: 'Cinema Talatona', address: 'Via S8, Talatona', base: 3500, rooms: ['2D', '3D', 'VIP'] },
  { name: 'Cinema Viana', address: 'Viana Park, Viana', base: 3000, rooms: ['2D', '2D'] },
] as const;

type DemoMovie = Omit<Prisma.MovieCreateInput, 'posterUrl' | 'backdropUrl' | 'slug'> & { slug: string };

const NOW: DemoMovie[] = [
  {
    title: 'Horizonte Vermelho', slug: 'horizonte-vermelho', durationMin: 128, ageRating: 14, rating: 4.7, featured: true,
    genres: ['Acção', 'Aventura'], cast: ['A. Mendes', 'J. Kiala', 'R. Sousa', 'M. Domingos'], language: 'Legendado PT',
    releaseDate: fromLuanda('2026-12-11'),
    synopsis: 'Quando o último satélite cai sobre o deserto do Namibe, uma equipa improvável tem 48 horas para impedir o colapso do continente. Uma corrida contra o tempo entre dunas, tempestades e segredos antigos.',
  },
  {
    title: 'Ngola: A Lenda', slug: 'ngola-a-lenda', durationMin: 114, ageRating: 12, rating: 4.8, featured: true,
    genres: ['Aventura'], cast: ['P. Nzinga', 'L. Cassule'], language: 'Português', releaseDate: fromLuanda('2026-12-11'),
    synopsis: 'Um jovem ferreiro descobre que a espada que está a forjar pertenceu ao primeiro rei do Ndongo, e que há quem faça tudo para a recuperar.',
  },
  {
    title: 'Ecos do Deserto', slug: 'ecos-do-deserto', durationMin: 107, ageRating: 14, rating: 4.3, featured: true,
    genres: ['Drama'], cast: ['T. Avelino', 'C. Muxito'], language: 'Português', releaseDate: fromLuanda('2026-12-04'),
    synopsis: 'Vinte anos depois de partir, uma geóloga regressa à aldeia onde cresceu e encontra uma voz que julgava perdida.',
  },
  {
    title: 'Operação Kalahari', slug: 'operacao-kalahari', durationMin: 121, ageRating: 16, rating: 4.5, featured: true,
    genres: ['Thriller', 'Acção'], cast: ['D. Cabral', 'N. Reis'], language: 'Legendado PT', releaseDate: fromLuanda('2026-12-04'),
    synopsis: 'Uma agente reformada volta ao terreno para uma última missão na fronteira, onde ninguém é quem diz ser.',
  },
  {
    title: 'Noites de Luanda', slug: 'noites-de-luanda', durationMin: 99, ageRating: 12, rating: 4.2,
    genres: ['Romance'], cast: ['S. Pinto', 'E. Gaspar'], language: 'Português', releaseDate: fromLuanda('2026-11-27'),
    synopsis: 'Dois desconhecidos partilham o mesmo táxi numa noite de chuva na Marginal. A cidade trata do resto.',
  },
  {
    title: 'Planeta Azul 2', slug: 'planeta-azul-2', durationMin: 92, ageRating: 6, rating: 4.8, featured: true,
    genres: ['Animação', 'Família'], cast: ['Vozes: B. Lima', 'K. Tavares'], language: 'Dobrado PT', releaseDate: fromLuanda('2026-12-11'),
    synopsis: 'A tartaruga Kimba e os amigos mergulham até ao fundo do oceano para devolver a cor ao recife.',
  },
  {
    title: 'O Último Semba', slug: 'o-ultimo-semba', durationMin: 118, ageRating: 6, rating: 4.6,
    genres: ['Musical', 'Drama'], cast: ['V. Bento', 'I. Salvador'], language: 'Português', releaseDate: fromLuanda('2026-11-27'),
    synopsis: 'Uma antiga banda do Sambizanga junta-se para um concerto de despedida, e para acertar contas com o passado.',
  },
  {
    title: 'Pequenos Heróis', slug: 'pequenos-herois', durationMin: 96, ageRating: 6, rating: 4.4,
    genres: ['Família', 'Comédia'], cast: ['G. Manuel', 'F. Neto'], language: 'Português', releaseDate: fromLuanda('2026-12-04'),
    synopsis: 'Quando o parque do bairro é posto à venda, cinco crianças decidem que são elas que o vão salvar.',
  },
];

const soon = (title: string, slug: string, date: string, genre: string, synopsis: string): DemoMovie => ({
  title, slug, synopsis, durationMin: 110, ageRating: 12, genres: [genre], cast: [], language: 'Português', releaseDate: fromLuanda(date),
});
const SOON = [
  soon('Cidade de Vidro', 'cidade-de-vidro', '2026-12-25', 'Ficção científica', 'Numa cidade onde nada se esconde, alguém desapareceu.'),
  soon('Maré Alta', 'mare-alta', '2026-12-30', 'Aventura', 'Três irmãos, um barco de pesca e a maior onda do século.'),
  soon('A Rainha Njinga', 'a-rainha-njinga', '2027-01-08', 'História', 'A vida da rainha que enfrentou um império.'),
  soon('Turbo 3', 'turbo-3', '2027-01-15', 'Acção', 'A última corrida começa no Lubango.'),
  soon('Sombras', 'sombras', '2027-01-22', 'Terror', 'Há uma casa na ilha onde a luz nunca chega.'),
  soon('Kuduro Fever', 'kuduro-fever', '2027-01-29', 'Musical', 'Um concurso, dois bairros, uma só pista de dança.'),
];

/** Sala normal: 10 filas em blocos de 4 + 10 + 4, com as duas últimas VIP. Sala VIP: 5 filas de 4 + 4. */
function layout(vipRoom: boolean) {
  const rows = vipRoom ? 'ABCDE' : 'ABCDEFGHIJ';
  const blocks = vipRoom ? [4, 4] : [4, 10, 4];
  return [...rows].flatMap((row, y) => {
    let number = 0;
    return blocks.flatMap((size, block) =>
      Array.from({ length: size }, () => {
        number += 1;
        const kind: SeatKind =
          y === rows.length - 1 && number <= 2 ? 'ACCESSIBLE' : vipRoom || y >= rows.length - 2 ? 'VIP' : 'STANDARD';
        return { row, number, x: number + block, y, kind };
      }),
    );
  });
}

function prices(base: number): Prisma.PriceRuleCreateWithoutCinemaInput[] {
  const validFrom = fromLuanda('2026-01-01');
  const table = (format: Format, normal: number) =>
    ([['NORMAL', normal], ['STUDENT', normal * 0.8], ['CHILD', normal - 1000], ['SENIOR', normal - 1000]] as const).map(
      ([ticketType, amount]) => ({ format, ticketType, amount, validFrom }),
    );
  const standard = table('F2D', base);
  return [
    ...standard,
    ...table('F3D', base + 1000),
    ...table('VIP', base + 4000),
    // Terça-feira ZAP: 2D a 2.500 Kz no máximo
    ...standard.map((r) => ({ ...r, weekday: 2, amount: Math.min(2500, r.amount) })),
  ];
}

const SNACKS = [
  { name: 'Combo Casal', description: '2 pipocas M + 2 refrigerantes', emoji: '🍿🥤', price: 4500, dailyStock: 100 },
  { name: 'Combo Hot Dog', description: 'Hot dog + refrigerante', emoji: '🌭🥤', price: 2800, dailyStock: 80 },
  { name: 'Pipoca Grande', description: 'Doce ou salgada', emoji: '🍿', price: 2000, dailyStock: 200 },
];

async function seedCatalog(db: PrismaClient) {
  for (const { name, address, base, rooms } of CINEMAS) {
    await db.cinema.create({
      data: {
        name,
        address,
        city: 'Luanda',
        priceRules: { create: prices(base) },
        snacks: { create: SNACKS },
        rooms: {
          create: rooms.map((type, i) => ({
            name: type === 'VIP' ? 'Sala VIP' : `Sala ${i + 1}`,
            formats: type === 'VIP' ? ['VIP'] : type === '3D' ? ['F2D', 'F3D'] : ['F2D'],
            seats: { create: layout(type === 'VIP') },
          })),
        },
      },
    });
  }
  await db.movie.createMany({
    data: [...NOW, ...SOON].map((m) => ({
      ...m,
      genres: m.genres as string[],
      cast: m.cast as string[],
      posterUrl: `/posters/${m.slug}.svg`,
      backdropUrl: `/posters/${m.slug}-wide.svg`,
    })),
  });
  await db.promotion.create({
    data: { code: 'CINEMAFAN10', kind: 'FIXED', value: 1000, minTotal: 3000, validFrom: fromLuanda('2026-01-01'), validTo: fromLuanda('2028-01-01') },
  });
}

/** Garante sessões para os próximos dias, para o exemplo nunca ficar vazio. */
async function seedSessions(db: PrismaClient) {
  const movies = await db.movie.findMany({ where: { slug: { in: NOW.map((m) => m.slug) } }, orderBy: { slug: 'asc' } });
  const rooms = await db.room.findMany({
    where: { cinema: { name: { in: CINEMAS.map((c) => c.name) } } },
    orderBy: [{ cinema: { name: 'asc' } }, { name: 'asc' }],
  });
  if (!movies.length) return;
  const sessions = rooms.flatMap((room, r) =>
    Array.from({ length: DAYS }, (_, d) => luandaDay(new Date(Date.now() + d * DAY_MS))).flatMap((day) =>
      SLOTS.map((time, s) => {
        const movie = movies[(r * 3 + s) % movies.length];
        const startsAt = new Date(fromLuanda(day, time).getTime() + (r % 4) * 5 * MINUTE_MS);
        const format: Format = room.formats.includes('VIP') ? 'VIP' : room.formats.includes('F3D') && s % 2 ? 'F3D' : 'F2D';
        return {
          movieId: movie.id,
          roomId: room.id,
          startsAt,
          endsAt: new Date(startsAt.getTime() + (movie.durationMin + CLEANING_MIN) * MINUTE_MS),
          format,
          status: 'PUBLISHED' as const,
        };
      }),
    ),
  );
  const { count } = await db.session.createMany({ data: sessions, skipDuplicates: true });
  console.log(`Seed: ${count} sessões novas`);
}

/** Administrador inicial (SEED_ADMIN_EMAIL / SEED_ADMIN_PASSWORD). Só é criado se ainda não existir. */
async function seedAdmin(db: PrismaClient) {
  const email = process.env.SEED_ADMIN_EMAIL?.trim().toLowerCase();
  const password = process.env.SEED_ADMIN_PASSWORD ?? '';
  if (!email) return;
  if (password.length < 12 || password === 'trocar') {
    console.warn('Seed: SEED_ADMIN_PASSWORD tem de ter pelo menos 12 caracteres; administrador não criado.');
    return;
  }
  if (await db.user.findUnique({ where: { email } })) return;
  await db.user.create({ data: { name: 'Administrador', email, role: 'ADMIN', passwordHash: await hashSecret(password) } });
  console.log(`Seed: administrador ${email} criado`);
}

/** Contas de exemplo (só com SEED_DEMO=true). Palavra-passe e PINs conhecidos: nunca usar em produção. */
export const DEMO_PASSWORD = 'zapdemo2026';
const DEMO_USERS: { email: string; name: string; role: Role; pin?: string }[] = [
  { email: 'gestor@exemplo.ao', name: 'Gestor Belas', role: 'MANAGER', pin: '111111' },
  { email: 'bilheteira@exemplo.ao', name: 'Bilheteira Belas', role: 'BOX_OFFICE' },
  { email: 'porteiro@exemplo.ao', name: 'Porteiro Belas', role: 'STAFF_DOOR', pin: '123456' },
  { email: 'bar@exemplo.ao', name: 'Bar Belas', role: 'STAFF_BAR', pin: '654321' },
  { email: 'cliente@exemplo.ao', name: 'Cliente Exemplo', role: 'CUSTOMER' },
];

async function seedDemoUsers(db: PrismaClient) {
  const belas = await db.cinema.findFirst({ where: { name: 'Cinema Belas Shopping' } });
  if (!belas) return;
  const passwordHash = await hashSecret(DEMO_PASSWORD);
  for (const u of DEMO_USERS) {
    if (await db.user.findUnique({ where: { email: u.email } })) continue;
    await db.user.create({
      data: {
        email: u.email,
        name: u.name,
        role: u.role,
        passwordHash,
        pinHash: u.pin ? await hashSecret(u.pin) : null,
        cinemaId: u.role === 'CUSTOMER' ? null : belas.id,
        phone: u.role === 'CUSTOMER' ? '+244923000111' : null,
      },
    });
  }
}

const db = new PrismaClient();
try {
  await seedAdmin(db);
  if (process.env.SEED_DEMO === 'true') {
    if (!(await db.cinema.count())) await seedCatalog(db);
    await seedSessions(db);
    await seedDemoUsers(db);
  }
} finally {
  await db.$disconnect();
}
