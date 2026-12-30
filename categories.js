// Expense categories (design/expenses-categories.html, version 1 "Tinted tiles"). The keys match the expense.category
// check in supabase/migrations/20270102120000_expense_category.sql. Expenses saved before categories existed are `other`.
// Tile colours live in style.css (.category-tile.<key>); names are strings.js keys `cat_<key>` (row) and `catShort_<key>` (picker).
export const CATEGORIES = ['food', 'groceries', 'transport', 'stay', 'sightseeing', 'entertainment', 'shopping', 'other'];

export const categoryOf = expense => CATEGORIES.includes(expense?.category) ? expense.category : 'other';

// 24 × 24 line icons, drawn with stroke="currentColor".
const PATHS = {
  food: '<path d="M6 3v6a2 2 0 0 0 4 0V3M8 11v10M17 21V3c-2 1.4-3 4-3 8h3"/>',
  groceries: '<path d="M3.5 9h17l-1.8 10.2a1 1 0 0 1-1 .8H6.3a1 1 0 0 1-1-.8z"/><path d="M8.5 9 11 4M15.5 9 13 4M9 13v3M12 13v3M15 13v3"/>',
  transport: '<rect x="5" y="3" width="14" height="14" rx="3"/><path d="M5 10h14M9 17l-2 4M15 17l2 4M9 13.5h0M15 13.5h0"/>',
  stay: '<path d="M3 19V6M3 15h18v4M21 15v-2a3 3 0 0 0-3-3h-7v5"/><circle cx="7" cy="11.5" r="1.6"/>',
  sightseeing: '<rect x="3" y="7" width="18" height="13" rx="2.5"/><path d="M8.5 7 10 4.5h4L15.5 7"/><circle cx="12" cy="13.5" r="3.3"/>',
  entertainment: '<path d="M3.5 8a1 1 0 0 1 1-1h15a1 1 0 0 1 1 1v2.2a2 2 0 0 0 0 3.6V16a1 1 0 0 1-1 1h-15a1 1 0 0 1-1-1v-2.2a2 2 0 0 0 0-3.6z"/><path d="M14.5 7.5v9" stroke-dasharray="1.5 2.2"/>',
  shopping: '<path d="M5.5 8h13l-1 12.2H6.5z"/><path d="M9 10V6.5a3 3 0 0 1 6 0V10"/>',
  other: '<path d="M6 12h.01M12 12h.01M18 12h.01" stroke-width="3"/>',
  // Not a category: payments between travelers get their own neutral tile so rows stay aligned.
  payment: '<path d="M4 8h14M14 4l4 4-4 4M20 16H6M10 12l-4 4 4 4"/>'
};

export const categoryIcon = key => `<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">${PATHS[key] ?? PATHS.other}</svg>`;
