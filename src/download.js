// File downloads shared by Practice (one scorecard) and Tournament (a day's standings):
// .ibf -- "International Balut Format", which is literally just CSV, saved as
// `<name>.ibf.csv` so it still opens straight into an editor or spreadsheet -- and .xlsx.

export function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

function csvCell(value) {
  const s = value === '' || value == null ? '' : String(value);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function gridToCSV(grid) {
  return grid.map((row) => row.map(csvCell).join(',')).join('\n') + '\n';
}

// `name` without extension: writes <name>.ibf.csv.
export function downloadIBF(grid, name) {
  downloadBlob(new Blob([gridToCSV(grid)], { type: 'text/csv;charset=utf-8;' }), `${name}.ibf.csv`);
}

// `name` without extension: writes <name>.xlsx with one sheet.
export async function downloadXLSX(grid, name, sheet) {
  // Load SheetJS on demand so it isn't in the main bundle (Excel is rarely used).
  const mod = await import('xlsx');
  const XLSX = mod.default || mod;
  const ws = XLSX.utils.aoa_to_sheet(grid);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, sheet);
  XLSX.writeFile(wb, `${name}.xlsx`);
}
