import { can, canViewAction, type PermissionSubject } from "@/lib/permissions";
import { prisma } from "@/lib/prisma";
import { costEstimateTotals, costEstimateLineTotal, isOrphanedLine, type CommissionMode } from "@/lib/calc/cost-estimate";
import { toNumber } from "@/lib/money";
import { amountDue, vatAmount, VAT_PERCENT, type VatMode } from "@/lib/calc/payments";
import { SERVICE_CHARGE_PERCENT } from "@/lib/calc/cost-estimate";
import { VatBadge } from "../../VatBadge";
import { CostEstimateCategorySheet } from "./CostEstimateCategorySheet";
import { SoldPriceForm } from "./SoldPriceForm";

interface CostItem {
  id: string;
  materialId: string | null;
  name: string;
  category: string;
  unit: string;
  qty: unknown;
  unitPrice: unknown;
  total: unknown;
  source: string;
  comment: string | null;
  material?: { rate: unknown } | null;
}

interface CostJob {
  id: string;
  costEstimateItems: CostItem[];
  costEstimateSoldPrice: unknown;
  costEstimateCommissionActive: boolean;
  costEstimateCommissionMode: CommissionMode;
  costEstimateCommissionPercent: unknown;
  costEstimateCommissionAmount: unknown;
  costEstimateServiceChargeActive: boolean;
  vatMode: VatMode | null;
}

export async function CostEstimateTab({
  job,
  user,
  locked,
}: {
  job: CostJob;
  user: PermissionSubject;
  locked: boolean;
}) {
  const materials = await prisma.material.findMany({ where: { active: true }, orderBy: { name: "asc" } });
  // CostEstimateCategorySheet is a client component (needs live Qty→Total
  // math as you type) — Prisma's Decimal fields can't cross that
  // server/client boundary as-is (React silently drops them), so they're
  // converted to plain numbers here before being passed down.
  const plainMaterials = materials.map((m) => ({
    id: m.id,
    name: m.name,
    unit: m.unit,
    category: m.category,
    rate: m.rate === null ? null : toNumber(m.rate),
  }));
  // Built field by field rather than spread, so the material relation's
  // Decimal rate never crosses into the client component. `total` is the
  // line priced at today's rate — the same figure the totals below add up.
  const plainItems = job.costEstimateItems.map((i) => ({
    id: i.id,
    materialId: i.materialId,
    name: i.name,
    category: i.category,
    unit: i.unit,
    qty: toNumber(i.qty),
    unitPrice: i.material ? toNumber(i.material.rate) : toNumber(i.unitPrice),
    total: costEstimateLineTotal(i),
    source: i.source,
    comment: i.comment,
    orphaned: isOrphanedLine(i),
  }));
  const cashMaterials = plainMaterials.filter((m) => m.category === "cash");
  const stockMaterials = plainMaterials.filter((m) => m.category === "stock");

  const editableQty = can(user, "manageCostEstimate") && !locked;
  const canAddAdhoc = can(user, "addCostEstimateItem") && !locked;
  const canSeeProfit = canViewAction(user, "manageSalePriceProfit");
  const canEditProfit = can(user, "manageSalePriceProfit") && !locked;

  const totals = costEstimateTotals(
    job.costEstimateItems,
    job.costEstimateSoldPrice,
    job.costEstimateCommissionActive,
    job.costEstimateCommissionMode,
    job.costEstimateCommissionPercent,
    job.costEstimateCommissionAmount,
    job.costEstimateServiceChargeActive
  );

  return (
    <div style={{ display: "grid", gap: 16 }}>
      {locked && <p className="label">This job&apos;s Cost Estimate is locked (status is past Draft).</p>}

      <CostEstimateCategorySheet
        category="cash"
        label="Cash"
        materials={cashMaterials}
        items={plainItems}
        jobId={job.id}
        editable={editableQty}
        canAddAdhoc={canAddAdhoc}
      />
      <CostEstimateCategorySheet
        category="stock"
        label="Stock"
        materials={stockMaterials}
        items={plainItems}
        jobId={job.id}
        editable={editableQty}
        canAddAdhoc={canAddAdhoc}
      />

      {/* Sale Price & Profit — View=false hides the whole card (Section 7.2). */}
      {canSeeProfit && (
        <div className="card" style={{ padding: 16 }}>
          <h3 style={{ marginTop: 0 }}>Sale Price & Profit</h3>
          {canEditProfit ? (
            <SoldPriceForm
              jobId={job.id}
              soldPrice={toNumber(job.costEstimateSoldPrice)}
              commissionActive={job.costEstimateCommissionActive}
              commissionMode={job.costEstimateCommissionMode}
              commissionPercent={toNumber(job.costEstimateCommissionPercent)}
              commissionAmount={toNumber(job.costEstimateCommissionAmount)}
              vatMode={job.vatMode}
            />
          ) : (
            <div className="label" style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
              <VatBadge mode={job.vatMode} />
              Sold Price{job.vatMode === "WithVat" ? " (before VAT)" : ""}: {toNumber(job.costEstimateSoldPrice).toLocaleString()} Br · Commission{" "}
              {job.costEstimateCommissionActive ? "active" : "off"}
            </div>
          )}
          <div className="form-row" style={{ marginTop: 14 }}>
            <div>
              <div className="label">Sub Total</div>
              <div className="mono">{totals.subTotal.toLocaleString()} Br</div>
            </div>
            <div>
              <div className="label">Commission</div>
              <div className="mono">{totals.commission.toLocaleString()} Br</div>
            </div>
            {job.costEstimateServiceChargeActive && (
              <div>
                <div className="label">Service Charge ({SERVICE_CHARGE_PERCENT}%)</div>
                <div className="mono">{totals.serviceCharge.toLocaleString()} Br</div>
              </div>
            )}
            <div>
              <div className="label">Profit</div>
              <div className="mono">{totals.profit.toLocaleString()} Br</div>
            </div>
            <div>
              <div className="label">Grand Total (Sold Price{job.vatMode === "WithVat" ? ", before VAT" : ""})</div>
              <div className="mono">{totals.grandTotal.toLocaleString()} Br</div>
            </div>
            {job.vatMode === "WithVat" && (
              <div>
                <div className="label">VAT {VAT_PERCENT}% · Total with VAT</div>
                <div className="mono">
                  {vatAmount(job.costEstimateSoldPrice, job.vatMode).toLocaleString()} · {amountDue(job.costEstimateSoldPrice, job.vatMode).toLocaleString()} Br
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
