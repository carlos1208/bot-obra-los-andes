// Pagos (solo Carlos, por su privado). /pago abre un menú, como el de las facturas: a quién (pestaña Trabajadores),
// qué (la semana con su valor según los festivos, un adelanto u otro concepto), valor y medio → vista previa →
// «Sí, guardar» o «Corregir campo». Desde el menú se agrega un trabajador nuevo (nombre, pago por semana y
// capítulo) o se repone la caja menor. También sirve escribir o dictar el pago: Gemini lo lee y va a la vista previa.
// Nada se escribe en Pagos hasta «Sí, guardar». El pago no se liga a un hito: los hitos son control de avance.
// La reposición de caja menor va a Pagos con a_quien = Caja menor y cuenta_12M = no, y responde con el arqueo:
// efectivo esperado + facturas sin reponer = fondo_caja_menor. Quien no cuenta en los 12 M (el residente de obra o
// un trabajador marcado así) va con cuenta_12M = no y sin capítulo.

import { claimStep, deleteSession, readSession, saveSession, type Session } from "../../_shared/db.ts";
import type { PrivateMessage } from "../../_shared/extractors.ts";
import {
  addDays,
  escapeHtml,
  formatPesos,
  normalize,
  parseAmount,
  parseDateInput,
  shortDate,
  todayISO,
} from "../../_shared/format.ts";
import { appendRow, readTabs } from "../../_shared/sheets.ts";
import {
  available12M,
  budgetChapters,
  findWorker,
  isPettyCash,
  isResident,
  masonPaid,
  mondayOf,
  PAYEES,
  payeesOf,
  payWeek,
  pettyCashBalance,
  pettyCashToRefill,
  readConfig,
  readWorkers,
  residentPaid,
  type Row,
  weekLabel,
  weeklyAmount,
  weeklyConcept,
  weekPaid,
  type Worker,
} from "../../_shared/site.ts";
import { answerCallback, editKeyboard, editMessageText, type Keyboard } from "../../_shared/telegram.ts";
import type { Context } from "../context.ts";
import { button, type FlowBase, isActiveButton, short } from "../ui.ts";
import { interpret } from "./interpret.ts";

/** Valor de sesiones.flujo para este flujo. */
export const FLOW = "pago";

const REFILL_CONCEPT = "Reposición de caja menor";
const EXAMPLE = "«le pagué 700 mil al albañil por Nequi» o «repuse 230 mil de caja menor»";
const METHODS = ["Efectivo", "Nequi", "Daviplata", "Transferencia"];
/** Capítulo que solo clasifica lo pagado antes: no se ofrece para un trabajador nuevo. */
const BEFORE_12M = "Pagado antes de los 12 M";
const CANCEL: Keyboard = [[button("Cancelar", "pag:x")]];

type Field = "payee" | "concept" | "amount" | "method" | "date" | "chapter";

const FIELD_NAMES: Record<Field, string> = {
  payee: "A quién",
  concept: "Concepto",
  amount: "Valor",
  method: "Medio",
  date: "Fecha",
  chapter: "Capítulo",
};

const ASK_FIELD: Partial<Record<Field, string>> = {
  payee: "Escribe a quién se le pagó.",
  concept: "Escribe el concepto.",
  amount: "Escribe el valor (por ejemplo 700.000 o 700 mil).",
  method: "Escribe el medio de pago (Nequi, efectivo, transferencia…).",
  date: "Escribe la fecha (por ejemplo 24/10 o ayer).",
};

interface Draft {
  payee: string;
  concept: string;
  amount: number | null;
  method: string;
  date: string;
  chapter: string;
}

/** Trabajador nuevo mientras se llena. */
interface NewWorker {
  nombre: string;
  semanal: number;
  festivo: number;
}

interface Data extends FlowBase {
  draft?: Draft;
  field?: Field;
  /** Nombres de los botones de «A quién», en el orden en que se mostraron. */
  names?: string[];
  /** Lunes de las semanas que se ofrecieron. */
  weeks?: string[];
  worker?: NewWorker;
  /** El pago no cuenta en los 12 M (se calcula al mostrar la vista previa). */
  outside?: boolean;
}

async function save(ctx: Context, step: string, data: Data): Promise<void> {
  await saveSession(ctx.chatId, ctx.userId, FLOW, step, { ...data, hilo: ctx.threadId ?? null });
}

/** Pagos solo los registra Carlos, en su privado. Devuelve si puede seguir. */
async function allowed(ctx: Context): Promise<boolean> {
  if (ctx.role !== "carlos") {
    await ctx.reply("Los pagos los registra Carlos.");
    return false;
  }
  if (ctx.place !== "private") {
    await ctx.reply("Los pagos van por tu privado con el bot.");
    return false;
  }
  return true;
}

// --- Menú ----------------------------------------------------------------------

const MENU_TEXT = `¿A quién le pagas?\nTambién puedes escribir o dictar el pago. Por ejemplo: ${EXAMPLE}.`;

function menuKeyboard(names: string[]): Keyboard {
  const rows: Keyboard = [];
  for (let i = 0; i < names.length; i += 2) {
    rows.push(names.slice(i, i + 2).map((n, k) => button(short(n, 24), `pag:w:${i + k}`)));
  }
  rows.push([button("➕ Agregar trabajador", "pag:new"), button("Reponer caja menor", "pag:rep")]);
  return [...rows, ...CANCEL];
}

/** /pago: menú de a quién se le paga. */
export async function start(ctx: Context): Promise<void> {
  if (!(await allowed(ctx))) return;
  await showMenu(ctx);
}

async function showMenu(ctx: Context, editId?: number): Promise<void> {
  const { Trabajadores } = await readTabs(["Trabajadores"]);
  const names = readWorkers(Trabajadores).map((w) => w.nombre);
  const msg = await show(ctx, MENU_TEXT, menuKeyboard(names), editId);
  await save(ctx, "menu", { names, msg });
}

/** Edita `editId` o manda un mensaje nuevo; devuelve el mensaje que queda con los botones. */
async function show(ctx: Context, text: string, keyboard: Keyboard, editId?: number): Promise<number> {
  if (!editId) return (await ctx.reply(text, keyboard)).message_id;
  await editMessageText(ctx.chatId, editId, text, keyboard);
  return editId;
}

/** Quita los botones de la pregunta anterior (todas llevan al menos «Cancelar»). */
async function clearButtons(ctx: Context, data: Data): Promise<void> {
  if (data.msg) await editKeyboard(ctx.chatId, data.msg);
}

/** Encabezado de los pasos: a quién, concepto y valor, lo que ya se sabe. */
function heading(d: Draft): string[] {
  if (isPettyCash(d.payee)) {
    return ["<b>Reposición de caja menor</b>", ...(d.amount === null ? [] : [`Valor: ${formatPesos(d.amount)}`])];
  }
  return [
    `<b>Pago a ${escapeHtml(d.payee)}</b>`,
    ...(d.concept ? [`Concepto: ${escapeHtml(d.concept)}`] : []),
    ...(d.amount === null ? [] : [`Valor: ${formatPesos(d.amount)}`]),
  ];
}

/** Eligió a quién: borrador con el capítulo del trabajador y la pregunta de qué se le paga. */
async function pickWorker(ctx: Context, name: string, editId?: number, notice?: string): Promise<void> {
  const sheet = await readSheet();
  const worker = findWorker(readWorkers(sheet.Trabajadores), name);
  const d: Draft = {
    payee: worker?.nombre ?? name,
    concept: "",
    amount: null,
    method: "",
    date: todayISO(),
    chapter: "",
  };
  if (counts12M(d, sheet) && worker) d.chapter = worker.capitulo;
  await askWhat(ctx, d, sheet, editId, notice);
}

/** Qué se le paga: la semana actual y la anterior (si cobra por semana), un adelanto u otro concepto. */
async function askWhat(ctx: Context, d: Draft, sheet: Sheet, editId?: number, notice?: string): Promise<void> {
  const worker = findWorker(readWorkers(sheet.Trabajadores), d.payee);
  const cfg = readConfig(sheet.Config);
  const rows: Keyboard = [];
  const weeks: string[] = [];
  let anyPaid = false;
  if (worker?.semanal) {
    const monday = mondayOf(todayISO());
    for (const m of [monday, addDays(monday, -7)]) {
      const week = payWeek(m, cfg);
      const paid = weekPaid(sheet.Pagos, worker.nombre, week);
      anyPaid ||= paid;
      const holiday = week.holidays.length ? ", festivo" : "";
      const label = `Semana ${weekLabel(week)}${holiday}: ${formatPesos(weeklyAmount(worker, week))}${
        paid ? " ✓" : ""
      }`;
      rows.push([button(label, `pag:s:${weeks.length}`)]);
      weeks.push(m);
    }
  }
  rows.push([button("Adelanto", "pag:ad"), button("Otro concepto", "pag:oc")]);
  rows.push([button("Volver", "pag:menu"), button("Cancelar", "pag:x")]);
  const text = [
    ...(notice ? [notice, ""] : []),
    ...heading(d),
    "¿Qué le pagas?",
    ...(anyPaid ? ["✓ = esa semana ya está en Pagos."] : []),
  ].join("\n");
  const msg = await show(ctx, text, rows, editId);
  await save(ctx, "que", { draft: d, weeks, msg });
}

async function askConcept(ctx: Context, d: Draft, editId: number): Promise<void> {
  const text = [...heading(d), "Escribe el concepto. Por ejemplo: «Instalación de la ventana»."].join("\n");
  await save(ctx, "concepto", { draft: d, msg: await show(ctx, text, CANCEL, editId) });
}

async function askAmount(ctx: Context, d: Draft, editId?: number): Promise<void> {
  const text = [...heading(d), "Escribe el valor. Por ejemplo: 200.000 o 200 mil."].join("\n");
  await save(ctx, "valor", { draft: d, msg: await show(ctx, text, CANCEL, editId) });
}

/** Reposición de caja menor: sugiere lo de las facturas sin reponer. */
async function askRefill(ctx: Context, editId: number): Promise<void> {
  const sheet = await readSheet();
  const toRefill = pettyCashToRefill(readConfig(sheet.Config), sheet.Gastos, sheet.Pagos);
  const d: Draft = {
    payee: "Caja menor",
    concept: REFILL_CONCEPT,
    amount: null,
    method: "",
    date: todayISO(),
    chapter: "",
  };
  const text = [
    ...heading(d),
    `Facturas sin reponer: ${formatPesos(toRefill)}.`,
    toRefill > 0 ? "Toca el valor o escribe otro." : "Escribe el valor.",
  ].join("\n");
  const rows = toRefill > 0 ? [[button(`Reponer ${formatPesos(toRefill)}`, "pag:rv")], ...CANCEL] : CANCEL;
  await save(ctx, "valor", { draft: d, msg: await show(ctx, text, rows, editId) });
}

async function askMethod(ctx: Context, d: Draft, editId?: number): Promise<void> {
  const rows: Keyboard = [];
  for (let i = 0; i < METHODS.length; i += 2) {
    rows.push(METHODS.slice(i, i + 2).map((m, k) => button(m, `pag:m:${i + k}`)));
  }
  rows.push([button("Otro (escribir)", "pag:mt"), button("Cancelar", "pag:x")]);
  const text = [...heading(d), "¿Por qué medio?"].join("\n");
  await save(ctx, "medio", { draft: d, msg: await show(ctx, text, rows, editId) });
}

// --- Trabajador nuevo ----------------------------------------------------------

const newHeading = (w: NewWorker) => `<b>Trabajador nuevo: ${escapeHtml(w.nombre)}</b>`;

/** Capítulos que se ofrecen para un trabajador nuevo. */
const workerChapters = (rows: Row[]) => budgetChapters(rows).filter((c) => normalize(c) !== normalize(BEFORE_12M));

async function askNewName(ctx: Context, editId: number): Promise<void> {
  const text = [
    "<b>Trabajador nuevo</b>",
    "Escribe el nombre o el oficio. Por ejemplo: «Electricista» o «Pintor Juan».",
  ].join("\n");
  await save(ctx, "nuevo_nombre", { msg: await show(ctx, text, CANCEL, editId) });
}

async function setNewName(ctx: Context, data: Data, text: string): Promise<void> {
  const name = text.replace(/\s+/g, " ").trim();
  if (!name || name.length > 40) {
    await ctx.reply("Escribe un nombre corto, de máximo 40 letras.");
    return;
  }
  if (isPettyCash(name)) {
    await ctx.reply("La caja menor se repone con su botón del menú. Escribe otro nombre.");
    return;
  }
  await clearButtons(ctx, data);
  const { Trabajadores } = await readTabs(["Trabajadores"]);
  const existing = findWorker(readWorkers(Trabajadores), name);
  if (existing) {
    return await pickWorker(ctx, existing.nombre, undefined, `${escapeHtml(existing.nombre)} ya estaba en la lista.`);
  }
  const worker: NewWorker = { nombre: name[0].toUpperCase() + name.slice(1), semanal: 0, festivo: 0 };
  const m = await ctx.reply(
    [newHeading(worker), "¿Cuánto se le paga por semana? Escribe el valor. Por ejemplo: 300 mil."].join("\n"),
    [[button("No cobra por semana", "pag:nw")], ...CANCEL],
  );
  await save(ctx, "nuevo_semanal", { worker, msg: m.message_id });
}

async function askNewHoliday(ctx: Context, worker: NewWorker): Promise<void> {
  const m = await ctx.reply(
    [
      newHeading(worker),
      `Por semana: ${formatPesos(worker.semanal)}.`,
      "¿Y una semana con festivo? Escribe el valor o toca «Lo mismo».",
    ].join("\n"),
    [[button(`Lo mismo: ${formatPesos(worker.semanal)}`, "pag:nf")], ...CANCEL],
  );
  await save(ctx, "nuevo_festivo", { worker, msg: m.message_id });
}

async function askNewChapter(ctx: Context, worker: NewWorker, editId?: number): Promise<void> {
  const chapters = workerChapters((await readTabs(["Presupuesto"])).Presupuesto);
  const rows: Keyboard = chapters.map((c, i) => [button(short(c), `pag:nc:${i}`)]);
  rows.push([button("No cuenta en los 12 M", "pag:nc:no")], ...CANCEL);
  const pay = worker.semanal
    ? `Por semana: ${formatPesos(worker.semanal)}; con festivo: ${formatPesos(worker.festivo)}.`
    : "Sin pago semanal.";
  const text = [newHeading(worker), pay, "¿En qué capítulo del presupuesto va lo que se le pague?"].join("\n");
  await save(ctx, "nuevo_capitulo", { worker, msg: await show(ctx, text, rows, editId) });
}

/** Guarda el trabajador en la pestaña Trabajadores y sigue con su pago. */
async function saveWorker(ctx: Context, data: Data, value: string, messageId: number): Promise<void> {
  const w = data.worker!;
  let chapter = "";
  if (value !== "no") {
    chapter = workerChapters((await readTabs(["Presupuesto"])).Presupuesto)[Number(value)] ?? "";
    if (!chapter) return;
  }
  if (!(await claimStep(ctx.chatId, ctx.userId, "nuevo_capitulo", "guardando"))) return;
  try {
    await appendRow("Trabajadores", {
      nombre: w.nombre,
      pago_semanal: w.semanal || "",
      pago_semana_festivo: w.semanal ? w.festivo : "",
      capitulo: chapter,
      cuenta_12M: value === "no" ? "no" : "sí",
    });
  } catch (e) {
    await save(ctx, "nuevo_capitulo", data);
    throw e;
  }
  await pickWorker(ctx, w.nombre, messageId, `✅ Agregué a ${escapeHtml(w.nombre)} a Trabajadores.`);
}

// --- Pago escrito o dictado -----------------------------------------------------

/** Lo que entendió Gemini de un pago o una reposición → vista previa (editando el «Un momento…»). */
export async function fromMessage(ctx: Context, got: PrivateMessage, wait: number): Promise<void> {
  const today = todayISO();
  const sheet = await readSheet();
  const refill = got.kind === "reposicion" || isPettyCash(got.payee);
  const payee = refill ? "Caja menor" : canonicalPayee(got.payee ?? "", sheet);
  const draft: Draft = {
    payee,
    concept: refill ? REFILL_CONCEPT : got.concept?.trim() ?? "",
    amount: got.amount,
    method: got.method?.trim() ?? "",
    date: (got.date && parseDateInput(got.date, today)) || today,
    chapter: "",
  };
  if (counts12M(draft, sheet)) {
    draft.chapter = findWorker(readWorkers(sheet.Trabajadores), payee)?.capitulo || got.chapter || "";
  }
  await showPreview(ctx, { draft }, wait, undefined, sheet);
}

/** El nombre de la lista si coincide (sin tildes ni mayúsculas); si no, como se escribió. */
function canonicalPayee(name: string, sheet: Sheet): string {
  const names = payeesOf(sheet.Pagos, readWorkers(sheet.Trabajadores));
  return names.find((p) => normalize(p) === normalize(name)) ?? name.trim();
}

/** Cuenta en los 12 M: no la caja menor, ni el residente de obra, ni un trabajador marcado con cuenta_12M = no. */
function counts12M(d: Draft, sheet: Sheet): boolean {
  if (isPettyCash(d.payee) || isResident(d.payee)) return false;
  return findWorker(readWorkers(sheet.Trabajadores), d.payee)?.cuenta12M ?? true;
}

// --- Vista previa ------------------------------------------------------------

interface Sheet {
  Config: Row[];
  Pagos: Row[];
  Gastos: Row[];
  Trabajadores: Row[];
}

const readSheet = (): Promise<Sheet> => readTabs(["Config", "Pagos", "Gastos", "Trabajadores"]);

function previewText(d: Draft, sheet: Sheet, notice?: string, saved = false): string {
  const cfg = readConfig(sheet.Config);
  const missing = "<i>falta</i>";
  const value = (s: string) => s ? escapeHtml(s) : "—";
  const refill = isPettyCash(d.payee);
  const resident = isResident(d.payee);
  const counts = counts12M(d, sheet);
  const lines = refill
    ? [
      "<b>Reposición de caja menor</b>",
      `Valor: ${d.amount === null ? missing : formatPesos(d.amount)}`,
      `Medio: ${value(d.method)}`,
      `Fecha: ${shortDate(d.date)}`,
      "Cuenta en los 12 M: no",
    ]
    : [
      "<b>Pago</b>",
      `A quién: ${d.payee ? escapeHtml(d.payee) : missing}`,
      `Concepto: ${value(d.concept)}`,
      `Valor: ${d.amount === null ? missing : formatPesos(d.amount)}`,
      `Medio: ${value(d.method)}`,
      `Fecha: ${shortDate(d.date)}`,
      ...(counts ? [`Capítulo: ${value(d.chapter)}`, "Cuenta en los 12 M: sí"] : [
        resident ? "Cuenta en los 12 M: no (salario del residente)" : "Cuenta en los 12 M: no",
      ]),
    ];
  if (saved) return lines.join("\n");

  const notes: string[] = [];
  if (refill) {
    const toRefill = pettyCashToRefill(cfg, sheet.Gastos, sheet.Pagos);
    notes.push(
      `Hoy: efectivo esperado ${formatPesos(pettyCashBalance(cfg, sheet.Gastos, sheet.Pagos))} y facturas sin reponer ${
        formatPesos(toRefill)
      }.`,
    );
  }
  return [...lines, ...(notes.length ? ["", ...notes] : []), ...(notice ? ["", notice] : [])].join("\n");
}

const PREVIEW_KEYBOARD: Keyboard = [
  [button("Sí, guardar", "pag:ok"), button("Corregir campo", "pag:c")],
  [button("Cancelar", "pag:x")],
];

/** Muestra la vista previa editando `editId` o en un mensaje nuevo. Lee la hoja en este momento si no la recibe. */
async function showPreview(ctx: Context, data: Data, editId?: number, notice?: string, sheet?: Sheet): Promise<void> {
  const d = data.draft!;
  const fresh = sheet ?? await readSheet();
  const msg = await show(ctx, previewText(d, fresh, notice), PREVIEW_KEYBOARD, editId);
  await save(ctx, "vista", { draft: d, msg, outside: !counts12M(d, fresh) });
}

function fieldKeyboard(d: Draft, outside: boolean): Keyboard {
  const fields: Field[] = isPettyCash(d.payee)
    ? ["payee", "amount", "method", "date"]
    : outside
    ? ["payee", "concept", "amount", "method", "date"]
    : ["payee", "concept", "amount", "method", "date", "chapter"];
  const rows: Keyboard = [];
  for (let i = 0; i < fields.length; i += 2) {
    rows.push(fields.slice(i, i + 2).map((f) => button(FIELD_NAMES[f], `pag:f:${f}`)));
  }
  rows.push([button("Volver", "pag:v")]);
  return rows;
}

// --- Botones «pag:…» -----------------------------------------------------------

/** Botones válidos en cada paso; «pag:x» (Cancelar) vale en todos. */
const STEP_ACTIONS: Record<string, string[]> = {
  menu: ["w", "new", "rep"],
  que: ["s", "ad", "oc", "menu"],
  valor: ["rv"],
  medio: ["m", "mt"],
  nuevo_semanal: ["nw"],
  nuevo_festivo: ["nf"],
  nuevo_capitulo: ["nc"],
  vista: ["ok", "c", "v", "f", "p", "cap"],
};

export async function onButton(ctx: Context): Promise<void> {
  const cb = ctx.callback!;
  const session = await readSession<Data>(ctx.chatId, ctx.userId);
  if (!session || session.flujo !== FLOW || !isActiveButton(session, ctx)) {
    await answerCallback(cb.id, "Ese botón ya no está activo.");
    return;
  }
  const [, action, value] = (cb.data ?? "").split(":");
  const data = session.datos;
  const messageId = cb.message!.message_id;
  const d = data.draft;

  if (action === "x") {
    await answerCallback(cb.id);
    await editMessageText(ctx.chatId, messageId, "Cancelado. No guardé nada.");
    await deleteSession(ctx.chatId, ctx.userId);
    return;
  }
  if (!STEP_ACTIONS[session.paso]?.includes(action)) {
    await answerCallback(cb.id, "Ese botón ya no está activo.");
    return;
  }
  await answerCallback(cb.id);
  switch (action) {
    // Menú
    case "w": {
      const name = data.names?.[Number(value)];
      if (name) await pickWorker(ctx, name, messageId);
      return;
    }
    case "new":
      return await askNewName(ctx, messageId);
    case "rep":
      return await askRefill(ctx, messageId);
    // Qué se paga
    case "menu":
      return await showMenu(ctx, messageId);
    case "s": {
      const monday = data.weeks?.[Number(value)];
      const sheet = await readSheet();
      const worker = findWorker(readWorkers(sheet.Trabajadores), d!.payee);
      if (!monday || !worker) return;
      const week = payWeek(monday, readConfig(sheet.Config));
      Object.assign(d!, { concept: weeklyConcept(week), amount: weeklyAmount(worker, week) });
      return await askMethod(ctx, d!, messageId);
    }
    case "ad":
      d!.concept = "Adelanto";
      return await askAmount(ctx, d!, messageId);
    case "oc":
      return await askConcept(ctx, d!, messageId);
    case "rv": {
      const sheet = await readSheet();
      d!.amount = pettyCashToRefill(readConfig(sheet.Config), sheet.Gastos, sheet.Pagos);
      return await askMethod(ctx, d!, messageId);
    }
    // Medio
    case "m": {
      const method = METHODS[Number(value)];
      if (!method) return;
      d!.method = method;
      return await showPreview(ctx, { draft: d }, messageId);
    }
    case "mt": {
      const text = [...heading(d!), ASK_FIELD.method!].join("\n");
      await save(ctx, "medio_texto", { draft: d, msg: await show(ctx, text, CANCEL, messageId) });
      return;
    }
    // Trabajador nuevo
    case "nw":
      Object.assign(data.worker!, { semanal: 0, festivo: 0 });
      return await askNewChapter(ctx, data.worker!, messageId);
    case "nf":
      data.worker!.festivo = data.worker!.semanal;
      return await askNewChapter(ctx, data.worker!, messageId);
    case "nc":
      return await saveWorker(ctx, data, value, messageId);
    // Vista previa
    case "ok":
      return await savePayment(ctx, session, messageId);
    case "c":
      await editKeyboard(ctx.chatId, messageId, fieldKeyboard(d!, data.outside ?? isResident(d!.payee)));
      return;
    case "v":
      return await showPreview(ctx, data, messageId);
    case "f":
      if (value === "payeeText") return await askText(ctx, data, "payee", messageId);
      if (value in FIELD_NAMES) return await chooseField(ctx, data, value as Field, messageId);
      return;
    case "p": {
      // A quién, desde la lista.
      const payee = (data.names ?? PAYEES)[Number(value)];
      const sheet = await readSheet();
      if (payee) setPayee(d!, payee, sheet);
      return await showPreview(ctx, { draft: d }, messageId, undefined, sheet);
    }
    case "cap": {
      const chapter = budgetChapters((await readTabs(["Presupuesto"])).Presupuesto)[Number(value)];
      if (chapter) d!.chapter = chapter;
      return await showPreview(ctx, data, messageId);
    }
  }
}

/**
 * Cambiar a quién: a Caja menor es una reposición; desde Caja menor, un pago normal. Toma el capítulo del
 * trabajador; quien no cuenta en los 12 M va sin capítulo.
 */
function setPayee(d: Draft, payee: string, sheet: Sheet): void {
  const wasRefill = isPettyCash(d.payee);
  d.payee = canonicalPayee(payee, sheet);
  if (isPettyCash(d.payee)) {
    Object.assign(d, { concept: REFILL_CONCEPT, chapter: "" });
    return;
  }
  if (wasRefill && d.concept === REFILL_CONCEPT) d.concept = "";
  const worker = findWorker(readWorkers(sheet.Trabajadores), d.payee);
  if (!counts12M(d, sheet)) d.chapter = "";
  else if (worker) d.chapter = worker.capitulo;
}

async function chooseField(ctx: Context, data: Data, field: Field, messageId: number): Promise<void> {
  if (field === "payee") {
    const { Trabajadores } = await readTabs(["Trabajadores"]);
    const names = [...readWorkers(Trabajadores).map((w: Worker) => w.nombre), "Caja menor"];
    const rows: Keyboard = [];
    for (let i = 0; i < names.length; i += 2) {
      rows.push(names.slice(i, i + 2).map((p, k) => button(short(p, 24), `pag:p:${i + k}`)));
    }
    rows.push([button("Otro (escribir)", "pag:f:payeeText"), button("Volver", "pag:v")]);
    await editKeyboard(ctx.chatId, messageId, rows);
    await save(ctx, "vista", { ...data, names });
    return;
  }
  if (field === "chapter") {
    const chapters = budgetChapters((await readTabs(["Presupuesto"])).Presupuesto);
    const rows: Keyboard = chapters.map((c, i) => [button(short(c), `pag:cap:${i}`)]);
    rows.push([button("Volver", "pag:v")]);
    await editKeyboard(ctx.chatId, messageId, rows);
    return;
  }
  await askText(ctx, data, field, messageId);
}

/** El campo se escribe: quita los botones y espera el texto. */
async function askText(ctx: Context, data: Data, field: Field, messageId: number): Promise<void> {
  await editKeyboard(ctx.chatId, messageId);
  await save(ctx, "campo", { ...data, field, msg: undefined });
  await ctx.reply(ASK_FIELD[field] ?? `Escribe ${FIELD_NAMES[field].toLowerCase()}.`);
}

// --- Mensajes mientras el flujo está abierto ---------------------------------

export async function resume(ctx: Context, session: Session<Data>): Promise<void> {
  const data = session.datos;
  const text = ctx.message?.text?.trim() ?? "";
  const step = session.paso;
  if (step === "menu" || step === "nota") return await freeText(ctx, data);
  if (step === "campo") return await setField(ctx, data, text);
  const textSteps = ["concepto", "valor", "medio_texto", "nuevo_nombre", "nuevo_semanal", "nuevo_festivo"];
  if (!textSteps.includes(step)) {
    await ctx.reply(step === "vista" ? "Usa los botones de la vista previa." : "Usa los botones de arriba.");
    return;
  }
  if (!text) {
    await ctx.reply("Escríbelo en texto, por favor.");
    return;
  }
  const d = data.draft;
  if (step === "nuevo_nombre") return await setNewName(ctx, data, text);
  if (step === "concepto" || step === "medio_texto") {
    await clearButtons(ctx, data);
    if (step === "medio_texto") {
      d!.method = text;
      return await showPreview(ctx, { draft: d });
    }
    d!.concept = text;
    return await askAmount(ctx, d!);
  }
  const n = parseAmount(text);
  if (n === null || n <= 0) {
    await ctx.reply("No entendí el valor. Escribe por ejemplo 300.000 o 300 mil.");
    return;
  }
  await clearButtons(ctx, data);
  if (step === "valor") {
    d!.amount = n;
    return await askMethod(ctx, d!);
  }
  const worker = data.worker!;
  if (step === "nuevo_semanal") {
    Object.assign(worker, { semanal: n, festivo: n });
    return await askNewHoliday(ctx, worker);
  }
  worker.festivo = n;
  await askNewChapter(ctx, worker);
}

/** Pago escrito o dictado en el menú (o en el paso viejo «nota»): lo lee Gemini. */
async function freeText(ctx: Context, data: Data): Promise<void> {
  const read = await interpret(ctx);
  if (!read) {
    await ctx.reply(`Escribe o dicta el pago. Por ejemplo: ${EXAMPLE}.`);
    return;
  }
  if (read.got.kind !== "pago" && read.got.kind !== "reposicion") {
    await editMessageText(ctx.chatId, read.wait, `No entendí el pago. Escríbelo así: ${EXAMPLE}.`);
    return;
  }
  await clearButtons(ctx, data);
  return await fromMessage(ctx, read.got, read.wait);
}

async function setField(ctx: Context, data: Data, text: string): Promise<void> {
  const d = data.draft!;
  const field = data.field!;
  if (!text) {
    await ctx.reply(ASK_FIELD[field] ?? `Escribe ${FIELD_NAMES[field].toLowerCase()} en texto.`);
    return;
  }
  if (field === "amount") {
    const n = parseAmount(text);
    if (n === null) {
      await ctx.reply("No entendí el valor. Escribe por ejemplo 700.000 o 700 mil.");
      return;
    }
    d.amount = n;
  } else if (field === "date") {
    const iso = parseDateInput(text, todayISO());
    if (!iso) {
      await ctx.reply("No entendí la fecha. Escribe por ejemplo 24/10 o ayer.");
      return;
    }
    d.date = iso;
  } else if (field === "concept" || field === "method") {
    d[field] = text;
  }
  const sheet = await readSheet();
  if (field === "payee") setPayee(d, text, sheet);
  await showPreview(ctx, { draft: d }, undefined, undefined, sheet);
}

// --- Guardar -----------------------------------------------------------------

async function savePayment(ctx: Context, session: Session<Data>, messageId: number): Promise<void> {
  const data = session.datos;
  const d = data.draft!;
  if (!d.payee || d.amount === null) {
    const what = !d.payee ? "a quién se le pagó" : "el valor";
    await showPreview(ctx, data, messageId, `⚠️ Falta ${what}. Toca «Corregir campo».`);
    return;
  }
  if (!(await claimStep(ctx.chatId, ctx.userId, "vista", "guardando"))) return;

  const refill = isPettyCash(d.payee);
  const resident = isResident(d.payee);
  let before!: Sheet;
  try {
    before = await readSheet();
    const counts = counts12M(d, before);
    await appendRow("Pagos", {
      fecha: d.date,
      a_quien: d.payee,
      concepto: d.concept,
      capitulo: counts ? d.chapter : "",
      valor: d.amount,
      medio: d.method,
      cuenta_12M: counts ? "sí" : "no",
      registrado_por: "Carlos",
    });
  } catch (e) {
    // No quedó guardado: se puede volver a tocar «Sí, guardar».
    await save(ctx, "vista", data);
    throw e;
  }

  const fresh = await readSheet();
  await editMessageText(ctx.chatId, messageId, `${previewText(d, fresh, undefined, true)}\n\n✅ Guardado.`);
  await deleteSession(ctx.chatId, ctx.userId);
  const cfg = readConfig(fresh.Config);
  if (refill) {
    // Arqueo con la hoja de antes de esta reposición: efectivo esperado + facturas sin reponer = fondo.
    const cash = pettyCashBalance(cfg, before.Gastos, before.Pagos);
    const receipts = pettyCashToRefill(cfg, before.Gastos, before.Pagos);
    await ctx.reply(
      [
        `Guardé la reposición de ${formatPesos(d.amount)}.`,
        "",
        "<b>Arqueo de caja menor</b>",
        `Efectivo esperado antes de reponer: ${formatPesos(cash)}`,
        `Facturas sin reponer: ${formatPesos(receipts)}`,
        `Efectivo + facturas = ${formatPesos(cash + receipts)} (fondo de caja menor)`,
        `Con la reposición, la caja queda en ${formatPesos(pettyCashBalance(cfg, fresh.Gastos, fresh.Pagos))}.`,
        ...(d.amount !== receipts
          ? [`⚠️ Se repusieron ${formatPesos(d.amount)} y las facturas sin reponer suman ${formatPesos(receipts)}.`]
          : []),
      ].join("\n"),
    );
    return;
  }
  const lines = [`Guardé ${formatPesos(d.amount)} a ${escapeHtml(d.payee)}.`];
  if (normalize(d.payee) === "albanil") {
    lines.push(`Al albañil se le ha pagado ${formatPesos(masonPaid(fresh.Pagos))} en total.`);
  }
  if (resident) {
    lines.push(
      `Al residente de obra se le ha pagado ${formatPesos(residentPaid(fresh.Pagos))} en total (fuera de los 12 M).`,
    );
  }
  lines.push(`Disponible de los 12 M: ${formatPesos(available12M(cfg, fresh.Gastos, fresh.Pagos))}.`);
  await ctx.reply(lines.join("\n"));
}
