import type { McpTool } from "./types";
import { dashboardSummary, getJob, listJobs, outstandingBalances } from "./jobs";
import { cashbookReport, crmLeads, installationRequests, pnlReport } from "./business";
import { getFile, listFiles, missingReceipts } from "./files";
import { canvasExpenses, canvasProjects } from "./canvas";
import { attendanceReport, inventoryStock, payrollReport, purchaseOrders, workshopSchedule } from "./operations";

/** Every tool the agent can call. All are read-only (see lib/mcp/readonlyDb.ts). */
export const TOOLS: McpTool[] = [
  dashboardSummary, listJobs, getJob, outstandingBalances, installationRequests,
  crmLeads, pnlReport, cashbookReport, attendanceReport, inventoryStock,
  purchaseOrders, workshopSchedule, payrollReport,
  listFiles, getFile, missingReceipts,
  canvasProjects, canvasExpenses,
];
