import { prisma } from "../lib/db.js";
import { buildCommercialReport, similarCases, type SimilarProposal } from "../domain/reports.js";
import { TREATMENT_LABEL, treatmentGroup, type TreatmentGroup } from "../domain/treatments.js";
import { clinicDefaults, isMode, resolveOptions } from "../domain/presentation.js";

export async function buildReport(clinicId: string, filters: { days: number; dentistId?: string }) {
  const since = filters.days > 0 ? new Date(Date.now() - filters.days * 86_400_000) : null;
  const [settings, rows] = await Promise.all([
    prisma.clinicSettings.findUnique({ where: { clinicId }, select: { presentationDefaults: true, noResponseDays: true } }),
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
    new Date(),
    settings?.noResponseDays,
  );
  return { periodDays: filters.days, ...report };
}

/** Tratamento principal de um plano: o grupo que soma mais valor. */
export function mainGroupOf(items: { name: string; total: number }[]): TreatmentGroup {
  const sums = new Map<TreatmentGroup, number>();
  for (const i of items) sums.set(treatmentGroup(i.name), (sums.get(treatmentGroup(i.name)) ?? 0) + i.total);
  return [...sums.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? "outro";
}

/** Números da própria clínica para planos parecidos com o que está sendo montado (últimos 24 meses). */
export async function similarFor(clinicId: string, plan: { items: { name: string; total: number }[]; total: number }) {
  const since = new Date(Date.now() - 730 * 86_400_000);
  const [settings, rows] = await Promise.all([
    prisma.clinicSettings.findUnique({ where: { clinicId }, select: { noResponseDays: true } }),
    prisma.proposal.findMany({
      where: { clinicId, createdAt: { gte: since } },
      select: {
        id: true, mode: true, stage: true, createdAt: true, presentedAt: true, decidedAt: true, validUntil: true, referenceTotal: true, subtotal: true, total: true, paymentMethod: true, dentistId: true,
        items: { select: { description: true, total: true, decision: true, paidAt: true } },
      },
    }),
  ]);
  const history: SimilarProposal[] = rows.map((p) => {
    const items = p.items.map((i) => ({ name: i.description, total: i.total, decision: i.decision, paidAt: i.paidAt }));
    return { ...p, hasImages: false, dentistName: "", paidExternally: false, items, mainGroup: mainGroupOf(items) };
  });
  const group = mainGroupOf(plan.items);
  return { group, ...similarCases(history, { mainGroup: group, groupLabel: TREATMENT_LABEL[group], total: plan.total }, new Date(), settings?.noResponseDays) };
}
