// Papa Parse's default escapeFormulae regex uses .* and $; it misses
// formulas containing newlines. Match the dangerous prefix only, including
// leading whitespace and full-width spreadsheet operators.
export const csvFormulaPrefix = /^(?:[\t\r\n]|[\s\uFEFF]*[=+\-@＝＋－＠])/u;
