// Writes daily-items.json in its hand-edited shape: one item per line.
const one = (o) => JSON.stringify(o).replace(/([,:])(?=["{\[\d-])/g, '$1 ').replace(/\{/g, '{ ').replace(/\}/g, ' }');

export function formatItems(d) {
  return '{\n'
    + `  "about": ${JSON.stringify(d.about)},\n`
    + `  "launchDate": ${JSON.stringify(d.launchDate)},\n`
    + `  "items": [\n${d.items.map((i) => `    ${one(i)}`).join(',\n')}\n  ]\n}\n`;
}
