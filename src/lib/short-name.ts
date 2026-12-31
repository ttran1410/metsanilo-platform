/** "Päivi M." of "Päivi Mäki": a review is public, so the whole surname is the customer's own choice (#1214). One word stays as it is. */
export function shortName(name: string) {
  const words = name.trim().split(/\s+/);
  return words.length < 2 ? words[0] : `${words[0]} ${[...words.at(-1)!][0].toUpperCase()}.`;
}
