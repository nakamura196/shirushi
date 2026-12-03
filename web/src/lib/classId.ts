/** クラスの表示名なら ID に直す。どちらでもなければそのまま (人物名の検索)。 */
export function toClassId(v: string, classNames?: Readonly<Record<string, string>>): string {
  if (!classNames || !v || v in classNames) return v;
  const hit = Object.entries(classNames).find(([, name]) => name === v);
  return hit ? hit[0] : v;
}
