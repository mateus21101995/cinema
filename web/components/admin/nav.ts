import type { Role } from "@/lib/auth";

/** Menu do backoffice. `roles` = quem vê a entrada (a API volta a verificar). */
export interface NavItem {
  href: string;
  label: string;
  roles: Role[];
}

const ALL: Role[] = ["BOX_OFFICE", "MANAGER", "ADMIN"];
const MANAGE: Role[] = ["MANAGER", "ADMIN"];

export const NAV: { group: string; items: NavItem[] }[] = [
  {
    group: "Operação",
    items: [
      { href: "/admin", label: "Painel", roles: MANAGE },
      { href: "/admin/bilheteira", label: "Bilheteira", roles: ALL },
      { href: "/admin/pedidos", label: "Vendas e bilhetes", roles: ALL },
      { href: "/admin/reembolsos", label: "Reembolsos", roles: MANAGE },
    ],
  },
  {
    group: "Programação",
    items: [
      { href: "/admin/filmes", label: "Filmes", roles: MANAGE },
      { href: "/admin/sessoes", label: "Sessões", roles: MANAGE },
      { href: "/admin/cinemas", label: "Cinemas e salas", roles: MANAGE },
      { href: "/admin/precos", label: "Preços", roles: MANAGE },
      { href: "/admin/snacks", label: "Bar e snacks", roles: MANAGE },
      { href: "/admin/promocoes", label: "Promoções", roles: MANAGE },
    ],
  },
  {
    group: "Gestão",
    items: [
      { href: "/admin/clientes", label: "Clientes e Cinema Fã", roles: MANAGE },
      { href: "/admin/funcionarios", label: "Funcionários", roles: MANAGE },
      { href: "/admin/relatorios", label: "Relatórios", roles: MANAGE },
      { href: "/admin/auditoria", label: "Auditoria", roles: MANAGE },
      { href: "/admin/configuracoes", label: "Configurações", roles: ["ADMIN"] },
    ],
  },
];

export const ROLE_LABEL: Record<Role, string> = {
  CUSTOMER: "Cliente",
  STAFF_DOOR: "Porteiro",
  STAFF_BAR: "Bar",
  BOX_OFFICE: "Bilheteira",
  MANAGER: "Gestor de cinema",
  ADMIN: "Administrador",
};
