import { prisma } from "../lib/db.js";
import { buildCommercialReport } from "../domain/reports.js";
import { clinicDefaults, isMode, resolveOptions } from "../domain/presentation.js";

export async function buildReport(clinicId: string, filters: { days: number; dentistId?: string }) {
  const since = filters.days > 0 ? new Date(Date.now() - filters.days * 86_400_000) : null;
  const [settings, rows] = await Promise.all([
    prisma.clinicSettings.findUnique({ where: { clinicId }, select: { presentationDefaults: true } }),
    prisma.proposal.findMany({
      where: { clinicId, ...(since ? { createdAt: { gte: since } } : {}), ...(filters.dentistId ? { dentistId: filters.dentistId } : {}) },
      select: {
        id: true, mode: true, options: true, stage: true, createdAt: true, presentedAt: true, decidedAt: true, validUntil: true,
        referenceTotal: true, subtotal: true, total: true, paymentMethod: true, dentistId: true,
        dentist: { select: { name: true } },
        items: { select: { description: true, total: true, decision: true, paidAt: true } },
        payments: { where: { status: "pago" }, select: { id: true }, take: 1 },
      },
    }),
  ]);
  const defaults = clinicDefaults(settings?.presentationDefaults);
  const report = buildCommercialReport(
    rows.map((p) => {
      const mode = isMode(p.mode) ? p.mode : "completo";
      const options = resolveOptions(mode, p.options, defaults);
      return {
        id: p.id, mode, hasImages: options.patientImages && options.imageIds.length > 0, stage: p.stage, createdAt: p.createdAt, presentedAt: p.presentedAt,
        decidedAt: p.decidedAt, validUntil: p.validUntil, referenceTotal: p.referenceTotal, subtotal: p.subtotal, total: p.total, paymentMethod: p.paymentMethod,
        dentistId: p.dentistId, dentistName: p.dentist.name, paidExternally: p.payments.length > 0,
        items: p.items.map((i) => ({ name: i.description, total: i.total, decision: i.decision, paidAt: i.paidAt })),
      };
    }),
  );
  return { periodDays: filters.days, ...report };
}
