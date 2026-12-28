// Markdown tables have one header row. Keep its semantics when CSS stacks rows.
function text(node) {
  return node.value ?? node.children?.map(text).join('') ?? '';
}

function annotate(table) {
  const head = table.children.find(node => node.tagName === 'thead');
  const body = table.children.find(node => node.tagName === 'tbody');
  const headers = head?.children.find(node => node.tagName === 'tr')
    ?.children.filter(node => node.tagName === 'th');
  if (!headers?.length || !body) return;

  table.properties.role = 'table';
  head.properties.role = body.properties.role = 'rowgroup';
  for (const header of headers) {
    header.properties.scope = 'col';
    header.properties.role = 'columnheader';
  }
  for (const group of [head, body]) {
    for (const row of group.children.filter(node => node.tagName === 'tr')) {
      row.properties.role = 'row';
      row.children.filter(node => node.tagName === 'td').forEach((cell, index) => {
        cell.properties.role = 'cell';
        cell.children.unshift({
          type: 'element', tagName: 'span',
          properties: { className: ['field-label'], ariaHidden: 'true' },
          children: [{ type: 'text', value: text(headers[index]) }]
        });
      });
    }
  }
}

export default function responsiveTables() {
  return function visit(node) {
    if (node.tagName === 'a') node.properties.tabIndex = 0;
    if (node.tagName === 'table') annotate(node);
    node.children?.forEach(visit);
  };
}
