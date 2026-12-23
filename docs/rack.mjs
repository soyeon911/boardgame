const rackColors = ['red', 'blue', 'black', 'orange', 'joker'];
const rankColor = t => rackColors.indexOf(t.c);
// Sort a copy of the visible hand; never mutate the game state or tile identities.
export function sortRack(hand, mode = 'color') {
  return [...hand].sort((a, b) => {
    const jokerOrder = Number(a.c === 'joker') - Number(b.c === 'joker');
    if (jokerOrder) return jokerOrder;
    const colorOrder = rankColor(a) - rankColor(b);
    const numberOrder = a.n - b.n;
    return (mode === 'number' ? numberOrder || colorOrder : colorOrder || numberOrder) || a.id.localeCompare(b.id);
  });
}
