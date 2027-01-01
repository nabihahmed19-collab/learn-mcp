import type { McpServer } from "@modelcontextprotocol/server";
import { RESOURCE_MIME_TYPE } from "@modelcontextprotocol/ext-apps/server";
import { WIDGETS } from "./ui.ts";

// `npm run build:widgets` (run before `cf dev` and `cf deploy`, see package.json) turns each
// widgets/*.tsx entry into one self-contained HTML file in widgets-dist/, with React, the
// ext-apps runtime and every style inlined. The `?raw` suffix makes Vite read that file as a
// plain string at build time, so the Worker ships the finished page, never a path to one.
import ordersTableHtml from "../../widgets-dist/widgets/orders-table.html?raw";
import salesChartHtml from "../../widgets-dist/widgets/sales-chart.html?raw";
import taskStatusHtml from "../../widgets-dist/widgets/task-status.html?raw";
import orderFormHtml from "../../widgets-dist/widgets/order-form.html?raw";

const PAGES: Record<string, { title: string; description: string; html: string }> = {
	[WIDGETS.ordersTable]: { title: "Orders table", description: "A table of this company's orders.", html: ordersTableHtml },
	[WIDGETS.salesChart]: { title: "Sales chart", description: "A bar chart of this company's sales.", html: salesChartHtml },
	[WIDGETS.taskStatus]: { title: "Report status", description: "The progress of a sales report, and then the report.", html: taskStatusHtml },
	[WIDGETS.orderForm]: { title: "Order form", description: "A form to record a new order.", html: orderFormHtml },
};

/** Registers every widget's HTML as a ui:// resource. The tools that use them are registered elsewhere. */
export function registerWidgetResources(server: McpServer): void {
	for (const [uri, page] of Object.entries(PAGES)) {
		server.registerResource(
			page.title,
			uri,
			{ title: page.title, description: page.description, mimeType: RESOURCE_MIME_TYPE },
			async () => ({ contents: [{ uri, mimeType: RESOURCE_MIME_TYPE, text: page.html }] }),
		);
	}
}
