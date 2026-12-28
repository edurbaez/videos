/**
 * manga / pierna: how far the garment goes along the limb (0–1 upper segment, 1–2 down to wrist/ankle).
 * camisa: collar and button line. Colours live in each character (`ropa`), so the same cut suits everyone.
 */
export const VESTUARIOS = {
  deportivo: { nombre: 'Deportivo', uso: 'T-shirt and shorts, for exercise', manga: 0.55, holguraManga: 0.8, pierna: 0.62, holguraPierna: 0.8 },
  casual: { nombre: 'Casual', uso: 'T-shirt and jeans, for daily life', manga: 0.62, holguraManga: 0.9, pierna: 1.92, holguraPierna: 0.55 },
  oficina: { nombre: 'Oficina', uso: 'shirt and trousers, for work, science or serious topics', manga: 1.93, holguraManga: 0.6, pierna: 1.97, holguraPierna: 0.8, camisa: true },
};
