/** Human card label for a rank index (0 = A … 8 = 9, 9 = ten-value). */
export function cardLabel(r: number): string {
  return r === 0 ? 'A' : r === 9 ? '10' : String(r + 1);
}
