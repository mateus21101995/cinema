export type SearchParams = Promise<Record<string, string | string[] | undefined>>;

/** Primeiro valor de um parâmetro do endereço, ou undefined se estiver vazio. */
export const one = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value) || undefined;
