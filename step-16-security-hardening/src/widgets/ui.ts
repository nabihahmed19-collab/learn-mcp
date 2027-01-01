// The one place that names every widget's ui:// address. A tool and its resource must
// agree on this string, so both sides import it from here instead of writing it twice.
export const WIDGETS = {
	ordersTable: "ui://widgets/orders-table.html",
	salesChart: "ui://widgets/sales-chart.html",
	taskStatus: "ui://widgets/task-status.html",
	orderForm: "ui://widgets/order-form.html",
} as const;

/** Tells the host which widget to render with a tool's result. Spread alongside scopeLabel(...). */
export const uiMeta = (resourceUri: string) => ({ ui: { resourceUri } });
