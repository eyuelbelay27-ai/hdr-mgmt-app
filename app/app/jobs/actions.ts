"use server";

import { revalidatePath } from "next/cache";
import { prisma } from "@/lib/prisma";
import { requireCurrentUser } from "@/lib/current-user";
import { requireAction, requirePage, PermissionError } from "@/lib/permissions";
import { nextJobNumber } from "@/lib/job-number";
import { saveUpload, getUploadedFile } from "@/lib/storage";
import { ethLong, requestedDeadlineError } from "@/lib/ethiopian";

export interface CreateJobState {
  error: string | null;
}

/**
 * Create Job (Section 7.8 / 8.2). Enforced server-side, not just hidden in
 * the UI (Section 2 / 10): a request from a user without `createJob` is
 * rejected here regardless of what the client sent. Both the Advance
 * Payment amount AND a picture of the payment are mandatory before the job
 * can be created — the picture is stored via lib/storage.ts and attached
 * as the Advance payment's receipt.
 */
export async function createJobAction(
  _prevState: CreateJobState,
  formData: FormData
): Promise<CreateJobState> {
  const user = await requireCurrentUser();

  try {
    requirePage(user, "jobs");
    requireAction(user, "createJob", "edit");
  } catch (err) {
    if (err instanceof PermissionError) return { error: err.message };
    throw err;
  }

  const clientName = String(formData.get("clientName") ?? "").trim();
  const title = String(formData.get("title") ?? "").trim();
  const clientPhone = String(formData.get("clientPhone") ?? "").trim();
  const clientAddress = String(formData.get("clientAddress") ?? "").trim();
  const advanceAmountRaw = String(formData.get("advanceAmount") ?? "").trim();
  const advanceAmount = Number(advanceAmountRaw);
  const proofFile = getUploadedFile(formData, "advanceProof");
  const salesRep = String(formData.get("salesRep") ?? "").trim();
  const requestedDeadline = String(formData.get("requestedDeadline") ?? "").trim();

  if (!clientName) return { error: "Client name is required." };
  if (!title) return { error: "Job title is required." };
  if (!clientPhone) return { error: "Client phone is required." };
  if (!clientAddress) return { error: "Client address is required." };
  if (!salesRep) return { error: "The sales rep's name is required." };
  const vatRaw = formData.get("vatMode");
  if (vatRaw !== "WithVat" && vatRaw !== "NoVat") return { error: "Choose whether the job is With VAT or No VAT." };
  const vatMode = vatRaw;
  const deadlineError = requestedDeadlineError(requestedDeadline);
  if (deadlineError) return { error: deadlineError };
  if (!advanceAmountRaw || !Number.isFinite(advanceAmount) || advanceAmount <= 0) {
    return { error: "Advance payment amount is required and must be greater than zero." };
  }
  if (!proofFile) {
    return { error: "A picture of the advance payment (receipt or transfer screenshot) is required." };
  }

  // Storing the proof goes over the network to object storage, so it can
  // genuinely fail on a weak connection or a large phone photo. Returned
  // as a form error rather than thrown, so the user gets a message they
  // can act on instead of losing everything they just typed.
  let proof;
  try {
    proof = await saveUpload(proofFile);
  } catch {
    return { error: "Couldn't upload the payment picture. Check your connection and try again — a smaller photo also helps." };
  }

  const jobNumber = await nextJobNumber();

  await prisma.job.create({
    data: {
      vatMode,
      // 3% service charge applies to every job created from now on.
      costEstimateServiceChargeActive: true,
      jobNumber,
      clientName,
      title,
      clientPhone,
      clientAddress,
      salesRep,
      requestedDeadline: new Date(requestedDeadline),
      payments: {
        create: {
          amount: advanceAmount,
          type: "Advance",
          date: new Date(),
          receiptName: proof.name,
          receiptUrl: proof.url,
          receiptKind: proof.kind,
        },
      },
      activity: {
        create: {
          text: `Job ${jobNumber} created by ${user.name} with an advance payment of ${advanceAmount} Br. Sales rep: ${salesRep}. Requested deadline: ${ethLong(requestedDeadline)}.`,
        },
      },
    },
  });

  revalidatePath("/jobs");
  return { error: null };
}
