# ZAP Cinemas

Sistema de venda de bilhetes. A especificação é o documento "ZAP Cinemas - Documentação do Sistema"
(v1.0); os códigos `RN-xx` nos comentários e nos testes referem-se às regras desse documento.

## Arrancar

Requisitos: Docker e Node.js.

```bash
npm start      # cria o .env com segredos aleatórios, constrói e arranca tudo
npm run logs
npm stop
npm run reset  # apaga a base de dados e volta a arrancar
npm test       # unitários + integração (usa contentores PostgreSQL e Redis descartáveis)
```

| O quê | Onde |
| --- | --- |
| Site | http://localhost |
| API | http://localhost/api/v1 |
| Swagger | http://localhost/api/docs |

Se a porta 80 estiver ocupada, muda `HTTP_PORT` e `APP_URL` no `.env`.

Com `SEED_DEMO=true` são criados cinemas, filmes e sessões de exemplo. O código promocional de
exemplo é `CINEMAFAN10`. Os pagamentos são **simulados** (`PAYMENT_PROVIDER_MODE=mock`): aprovam ao fim
de 5 segundos, ou recusam se o telemóvel terminar em `000`.

## Estrutura

- `api/`: NestJS 12, Prisma 6, PostgreSQL 16, Redis 7, BullMQ. O mesmo código corre como `api`
  (HTTP e WebSocket) e como `worker` (filas e tarefas periódicas).
- `web/`: Next.js 16. Site público e compra.
- `mobile/`: aplicação Expo, ainda sem desenvolvimento.
- `nginx/`: encaminha `/api`, `/socket.io` e `/uploads` para a api e o resto para o web.

As imagens enviadas no backoffice (cartazes e fundos dos filmes; JPG, PNG ou WebP até 5 MB) ficam
no volume `uploads` e são servidas em `/uploads/…`. `npm run reset` também as apaga.

`api`, `web` e `mobile` são repositórios git separados.

### Como se evita vender o mesmo lugar duas vezes

1. A reserva de lugares é um script Lua no Redis: ficam todos reservados ou nenhum (`hold.store.ts`).
2. Ao confirmar o pagamento, a venda é gravada numa transacção. A chave primária de `SoldSeat`
   (sessão + lugar) recusa duplicados mesmo que o Redis falhe (`payments.service.ts`).
3. Se o pagamento chegar tarde e os lugares já tiverem dono, o valor é reembolsado (RN-33).

### Ligar o gateway real do Multicaixa Express

Implementar `PaymentProvider` (`api/src/payments/payment-provider.ts`), registá-lo em
`payment-providers.ts` e pôr `PAYMENT_PROVIDER_MODE=live`. Em modo `live` sem gateway, o site
funciona em modo reserva (pagamento na bilheteira).

## Estado face ao plano (capítulo 15)

| Fase | Estado |
| --- | --- |
| 0. Base | Feita, excepto CI |
| 1. Programação | Site público feito. Falta o backoffice (filmes, salas, sessões, preços) |
| 2. Compra | Feita. SMS por fazer (sem fornecedor definido) |
| 3. Validação `/staff` e bilheteira | Por fazer |
| 4. Multicaixa Express real | Depende do contrato com o gateway |
| 5. Backoffice, ZAP Fã, contas de cliente, trocas | Por fazer |
| 6. Testes de carga e piloto | Por fazer |

## Diferenças face ao documento

- **Pastas:** `api/` e `web/` na raiz, em vez de `apps/*` e `packages/shared`, porque os projectos já
  existiam como repositórios separados.
- **Versões:** Next 16 e NestJS 12 (já instalados) em vez de 15 e 11; Vitest em vez de Jest.
- **Código do pedido:** `ZC-` + 6 letras e números. Cinco dígitos esgotavam-se em poucos meses.
- **Lugares VIP em salas normais:** pagam a tabela VIP do cinema. O documento não define o preço.
- **3 pagamentos falhados:** o pedido fica `FAILED` (diagrama 5.1). A RN-35 diz "cancelado"; o efeito
  é o mesmo, os lugares ficam livres.
- **Código promocional:** vai em `POST /orders` e em `POST /orders/quote` (cálculo do total sem criar
  pedido), em vez de `POST /orders/:id/promo`.
- **Estado de pagamento `REFUND_PENDING`:** acrescentado para não perder reembolsos se um processo parar.
