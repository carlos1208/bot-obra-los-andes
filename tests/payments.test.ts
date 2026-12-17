// Fase 5 de punta a punta: pago (sin ligarlo a un hito), salario del residente fuera de los 12 M, reposición de caja menor con arqueo,
// «Marcar H# cumplido», /pago y preguntas (una del hermano negada por hermano_ve_dinero).
import { assert, assertEquals, assertFalse, assertStringIncludes } from "jsr:@std/assert@1.0.19";
import {
  BROTHER,
  buttons,
  CARLOS,
  clearSent,
  clock,
  gemini,
  GROUP,
  lastText,
  message,
  processUpdate,
  resetSheet,
  rowsOf,
  sent,
  sheet,
  tables,
  tap,
  telegramFlood,
  timing,
  voice,
} from "./_world.ts";

clock.now = () => new Date("2026-10-31T15:00:00Z"); // sáb 31 oct, 10:00 en Bogotá
timing.retryWaitMs = 0;

const read = (over: Record<string, unknown> = {}) => ({
  transcript: "",
  kind: "pago",
  payee: "albañil",
  concept: "Hito H1",
  amount: 700000,
  method: "Nequi",
  date: "2026-10-31",
  chapter: "Albañil (jornal semanal)",
  topics: [],
  money: false,
  ...over,
});
const question = (topics: string[], money = false) =>
  read({ kind: "pregunta", payee: null, concept: null, amount: null, topics, money });

Deno.test("pago de 700.000 al albañil: vista previa sin hito, Pagos y Hitos sin tocar", async () => {
  await resetSheet();
  clearSent();
  gemini.replies.push(read());
  await processUpdate(message(CARLOS, { text: "le pagué 700 mil al albañil por el H1 por Nequi" }));
  assertEquals(sent.find((e) => e.method === "sendMessage")!.params.text, "Un momento…");
  // Gemini recibe la lista de a quién se paga, y nada de hitos.
  const call = gemini.calls.at(-1)!.body;
  const parts = call.contents[0].parts.map((p: { text?: string }) => p.text ?? "").join("\n");
  assertStringIncludes(parts, "A quién se paga: Albañil, Residente de obra, Carpintero");
  assert(!parts.includes("Cocina abierta"));
  assertEquals(call.generationConfig.responseFormat.text.schema.properties.milestone, undefined);

  const preview = lastText();
  assertStringIncludes(
    preview,
    "<b>Pago</b>\nA quién: Albañil\nConcepto: Hito H1\nValor: $700.000\nMedio: Nequi\nFecha: sáb 31 oct\n" +
      "Capítulo: Albañil (jornal semanal)\nCuenta en los 12 M: sí",
  );
  assert(!preview.includes("⚠️"));
  assertEquals(buttons(), ["Sí, guardar|pag:ok", "Corregir campo|pag:c", "Cancelar|pag:x"]);
  assertEquals(rowsOf("Pagos").length, 3); // nada escrito todavía

  const hitos = JSON.stringify(rowsOf("Hitos"));
  await processUpdate(tap(CARLOS, "pag:ok"));
  const pago = rowsOf("Pagos").at(-1)!;
  assertEquals(
    [pago.fecha, pago.a_quien, pago.concepto, pago.hito, pago.valor, pago.medio, pago.cuenta_12M, pago.registrado_por],
    ["2026-10-31", "Albañil", "Hito H1", "", 700000, "Nequi", "sí", "Carlos"],
  );
  assertEquals(JSON.stringify(rowsOf("Hitos")), hitos);
  assertEquals(
    lastText(),
    "Guardé $700.000 a Albañil.\nAl albañil se le ha pagado $900.000 en total.\n" +
      "Disponible de los 12 M: $11.300.000.",
  );
  assertEquals((tables.sesiones ?? []).length, 0);
});

Deno.test("albañil sin total: un pago grande no avisa nada", async () => {
  await resetSheet();
  clearSent();
  gemini.replies.push(read({ concept: "Pago al albañil", amount: 4_900_000 }));
  await processUpdate(message(CARLOS, { text: "le pagué 4,9 M al albañil" }));
  assert(!lastText().includes("⚠️"));
  // Corregir el valor sigue funcionando.
  await processUpdate(tap(CARLOS, "pag:c"));
  assert(buttons().includes("Valor|pag:f:amount"));
  await processUpdate(tap(CARLOS, "pag:f:amount"));
  await processUpdate(message(CARLOS, { text: "350 mil" }));
  assertStringIncludes(lastText(), "Valor: $350.000");
  await processUpdate(tap(CARLOS, "pag:x"));
  assertEquals(lastText(), "Cancelado. No guardé nada.");
  assertEquals(rowsOf("Pagos").length, 3);
});

Deno.test("salario del residente de obra: sin capítulo y fuera de los 12 M", async () => {
  await resetSheet();
  clearSent();
  gemini.replies.push(
    read({ payee: "Residente de obra", concept: "Semana del 26 al 31 oct", amount: 225000, method: "Nequi" }),
  );
  await processUpdate(message(CARLOS, { text: "le pagué 225 mil a mi hermano por la semana" }));
  const parts = gemini.calls.at(-1)!.body.contents[0].parts.map((p: { text?: string }) => p.text ?? "").join("\n");
  assertStringIncludes(parts, "A quién se paga: Albañil, Residente de obra, Carpintero");
  const preview = lastText();
  assertStringIncludes(
    preview,
    "A quién: Residente de obra\nConcepto: Semana del 26 al 31 oct\nValor: $225.000\nMedio: Nequi\n" +
      "Fecha: sáb 31 oct\nCuenta en los 12 M: no (salario del residente)",
  );
  assert(!preview.includes("Capítulo"));
  // Sin botón de capítulo al corregir.
  await processUpdate(tap(CARLOS, "pag:c"));
  assertFalse(buttons().includes("Capítulo|pag:f:chapter"));
  await processUpdate(tap(CARLOS, "pag:v"));

  await processUpdate(tap(CARLOS, "pag:ok"));
  const pago = rowsOf("Pagos").at(-1)!;
  assertEquals([pago.a_quien, pago.capitulo, pago.valor, pago.cuenta_12M], ["Residente de obra", "", 225000, "no"]);
  assertEquals(
    lastText(),
    "Guardé $225.000 a Residente de obra.\n" +
      "Al residente de obra se le ha pagado $225.000 en total (fuera de los 12 M).\n" +
      "Disponible de los 12 M: $12.000.000.",
  );
});

Deno.test("cambiar a quién a Residente de obra quita el capítulo", async () => {
  await resetSheet();
  clearSent();
  gemini.replies.push(read({ concept: "Semana", amount: 225000 }));
  await processUpdate(message(CARLOS, { text: "le pagué 225 mil por la semana" }));
  assertStringIncludes(lastText(), "Capítulo: Albañil (jornal semanal)\nCuenta en los 12 M: sí");
  await processUpdate(tap(CARLOS, "pag:c"));
  await processUpdate(tap(CARLOS, "pag:f:payee"));
  await processUpdate(tap(CARLOS, "pag:p:1"));
  assertStringIncludes(lastText(), "A quién: Residente de obra");
  assertStringIncludes(lastText(), "Cuenta en los 12 M: no (salario del residente)");
  await processUpdate(tap(CARLOS, "pag:ok"));
  const pago = rowsOf("Pagos").at(-1)!;
  assertEquals([pago.a_quien, pago.capitulo, pago.cuenta_12M], ["Residente de obra", "", "no"]);
});

Deno.test("reposición de caja menor: Pagos con cuenta_12M = no y arqueo", async () => {
  await resetSheet();
  clearSent();
  // Compras de la semana con caja menor: 87.500.
  addExpense({
    fecha: "2026-10-27",
    proveedor: "Ferretería",
    valor: 52500,
    medio_pago: "caja menor",
    cuenta_12M: "sí",
  });
  addExpense({ fecha: "2026-10-29", proveedor: "Depósito", valor: 35000, medio_pago: "caja menor", cuenta_12M: "sí" });
  gemini.replies.push(
    read({ kind: "reposicion", payee: "Caja menor", amount: 87500, method: null }),
  );
  await processUpdate(message(CARLOS, voice("v1")));
  assertEquals(sent.find((e) => e.method === "sendMessage")!.params.text, "Escuchando…");
  assertEquals(gemini.calls.at(-1)!.body.contents[0].parts.at(-1).inline_data.mime_type, "audio/ogg");
  const preview = lastText();
  assertStringIncludes(
    preview,
    "<b>Reposición de caja menor</b>\nValor: $87.500\nMedio: —\nFecha: sáb 31 oct\nCuenta en los 12 M: no",
  );
  assertStringIncludes(preview, "Hoy: efectivo esperado $12.500 y facturas sin reponer $87.500.");

  await processUpdate(tap(CARLOS, "pag:ok"));
  const pago = rowsOf("Pagos").at(-1)!;
  assertEquals(
    [pago.a_quien, pago.concepto, pago.hito, pago.capitulo, pago.valor, pago.cuenta_12M],
    ["Caja menor", "Reposición de caja menor", "", "", 87500, "no"],
  );
  assertEquals(
    lastText(),
    "Guardé la reposición de $87.500.\n\n<b>Arqueo de caja menor</b>\nEfectivo esperado antes de reponer: $12.500\n" +
      "Facturas sin reponer: $87.500\nEfectivo + facturas = $100.000 (fondo de caja menor)\n" +
      "Con la reposición, la caja queda en $100.000.",
  );
});

Deno.test("/pago abre el menú; solo Carlos y solo por privado; escribir el pago también sirve", async () => {
  await resetSheet();
  clearSent();
  await processUpdate(message(CARLOS, { text: "/pago" }, GROUP, 2));
  assertEquals(lastText(), "Los pagos van por tu privado con el bot.");
  await processUpdate(message(BROTHER, { text: "/pago" }));
  assertEquals(lastText(), "Los pagos los registra Carlos.");

  await processUpdate(message(CARLOS, { text: "/pago" }));
  assertStringIncludes(lastText(), "¿A quién le pagas?\nTambién puedes escribir o dictar el pago.");
  assertEquals(buttons(), [
    "Albañil|pag:w:0",
    "Residente de obra|pag:w:1",
    "Carpintero|pag:w:2",
    "Drywall|pag:w:3",
    "Aluminio y vidrio|pag:w:4",
    "Pulidor|pag:w:5",
    "Gases del Caribe|pag:w:6",
    "Triple A|pag:w:7",
    "➕ Agregar trabajador|pag:new",
    "Reponer caja menor|pag:rep",
    "Cancelar|pag:x",
  ]);
  gemini.replies.push(question(["pagos"], true));
  await processUpdate(message(CARLOS, { text: "¿cuánto le debo al albañil?" }));
  assertStringIncludes(lastText(), "No entendí el pago.");
  gemini.replies.push(
    read({ payee: "Drywall", concept: "Adelanto del drywall", amount: 300000 }),
  );
  await processUpdate(message(CARLOS, { text: "le di 300 mil al de drywall" }));
  // El capítulo sale de Trabajadores.
  assertStringIncludes(
    lastText(),
    "A quién: Drywall\nConcepto: Adelanto del drywall\nValor: $300.000\nMedio: Nequi\nFecha: sáb 31 oct\n" +
      "Capítulo: Drywall",
  );
  await processUpdate(tap(CARLOS, "pag:ok"));
  assertEquals(rowsOf("Pagos").at(-1)!.a_quien, "Drywall");
  assertEquals(rowsOf("Pagos").at(-1)!.capitulo, "Drywall");
  assertStringIncludes(lastText(), "Guardé $300.000 a Drywall.\nDisponible de los 12 M: $11.700.000.");
});

Deno.test("menú: semana del albañil con festivo, medio y guardar; la semana pagada sale con ✓", async () => {
  await resetSheet();
  clearSent();
  const before = clock.now;
  clock.now = () => new Date("2026-11-07T15:00:00Z"); // sáb 7 nov; el lun 2 es festivo
  try {
    await processUpdate(message(CARLOS, { text: "/pago" }));
    await processUpdate(tap(CARLOS, "pag:w:0"));
    assertEquals(lastText(), "<b>Pago a Albañil</b>\n¿Qué le pagas?");
    assertEquals(buttons(), [
      "Semana 2–7 nov, festivo: $300.000|pag:s:0",
      "Semana 26–31 oct: $350.000|pag:s:1",
      "Adelanto|pag:ad",
      "Otro concepto|pag:oc",
      "Volver|pag:menu",
      "Cancelar|pag:x",
    ]);
    // Un botón de otro paso ya no sirve.
    await processUpdate(tap(CARLOS, "pag:ok"));
    assertEquals(rowsOf("Pagos").length, 3);

    await processUpdate(tap(CARLOS, "pag:s:0"));
    assertEquals(
      lastText(),
      "<b>Pago a Albañil</b>\nConcepto: Pago semanal (2–7 nov, festivo lun 2)\nValor: $300.000\n¿Por qué medio?",
    );
    assertEquals(buttons(), [
      "Efectivo|pag:m:0",
      "Nequi|pag:m:1",
      "Daviplata|pag:m:2",
      "Transferencia|pag:m:3",
      "Otro (escribir)|pag:mt",
      "Cancelar|pag:x",
    ]);
    await processUpdate(tap(CARLOS, "pag:m:1"));
    assertStringIncludes(
      lastText(),
      "<b>Pago</b>\nA quién: Albañil\nConcepto: Pago semanal (2–7 nov, festivo lun 2)\nValor: $300.000\n" +
        "Medio: Nequi\nFecha: sáb 7 nov\nCapítulo: Albañil (jornal semanal)\nCuenta en los 12 M: sí",
    );
    assertEquals(rowsOf("Pagos").length, 3); // nada escrito todavía
    await processUpdate(tap(CARLOS, "pag:ok"));
    const pago = rowsOf("Pagos").at(-1)!;
    assertEquals(
      [pago.fecha, pago.a_quien, pago.concepto, pago.capitulo, pago.valor, pago.medio, pago.cuenta_12M],
      [
        "2026-11-07",
        "Albañil",
        "Pago semanal (2–7 nov, festivo lun 2)",
        "Albañil (jornal semanal)",
        300000,
        "Nequi",
        "sí",
      ],
    );
    assertStringIncludes(lastText(), "Guardé $300.000 a Albañil.");

    await processUpdate(message(CARLOS, { text: "/pago" }));
    await processUpdate(tap(CARLOS, "pag:w:0"));
    assertStringIncludes(lastText(), "✓ = esa semana ya está en Pagos.");
    assertEquals(buttons().slice(0, 2), [
      "Semana 2–7 nov, festivo: $300.000 ✓|pag:s:0",
      "Semana 26–31 oct: $350.000|pag:s:1",
    ]);
    await processUpdate(tap(CARLOS, "pag:menu"));
    assertStringIncludes(lastText(), "¿A quién le pagas?");
    await processUpdate(tap(CARLOS, "pag:x"));
    assertEquals(lastText(), "Cancelado. No guardé nada.");
    assertEquals(rowsOf("Pagos").length, 4);
  } finally {
    clock.now = before;
  }
});

Deno.test("menú: adelanto al residente con valor y medio escritos, fuera de los 12 M", async () => {
  await resetSheet();
  clearSent();
  await processUpdate(message(CARLOS, { text: "/pago" }));
  await processUpdate(tap(CARLOS, "pag:w:1"));
  assertEquals(buttons().slice(0, 2), ["Semana 26–31 oct: $225.000|pag:s:0", "Semana 19–24 oct: $225.000|pag:s:1"]);
  await processUpdate(tap(CARLOS, "pag:ad"));
  assertEquals(
    lastText(),
    "<b>Pago a Residente de obra</b>\nConcepto: Adelanto\nEscribe el valor. Por ejemplo: 200.000 o 200 mil.",
  );
  await processUpdate(message(CARLOS, { text: "cuánto?" }));
  assertStringIncludes(lastText(), "No entendí el valor.");
  const question = sent.length;
  await processUpdate(message(CARLOS, { text: "100 mil" }));
  // Se quitan los botones de la pregunta anterior.
  assert(sent.slice(question).some((e) => e.method === "editMessageReplyMarkup"));
  assertEquals(
    lastText(),
    "<b>Pago a Residente de obra</b>\nConcepto: Adelanto\nValor: $100.000\n¿Por qué medio?",
  );
  await processUpdate(tap(CARLOS, "pag:mt"));
  assertStringIncludes(lastText(), "Escribe el medio de pago");
  await processUpdate(message(CARLOS, { text: "Bancolombia" }));
  const preview = lastText();
  assertStringIncludes(preview, "Medio: Bancolombia");
  assertStringIncludes(preview, "Cuenta en los 12 M: no (salario del residente)");
  assert(!preview.includes("Capítulo"));
  await processUpdate(tap(CARLOS, "pag:ok"));
  const pago = rowsOf("Pagos").at(-1)!;
  assertEquals(
    [pago.a_quien, pago.concepto, pago.capitulo, pago.valor, pago.medio, pago.cuenta_12M],
    ["Residente de obra", "Adelanto", "", 100000, "Bancolombia", "no"],
  );
});

Deno.test("menú: agregar trabajador (con y sin pago semanal) y pagarle", async () => {
  await resetSheet();
  clearSent();
  await processUpdate(message(CARLOS, { text: "/pago" }));
  await processUpdate(tap(CARLOS, "pag:new"));
  assertEquals(
    lastText(),
    "<b>Trabajador nuevo</b>\nEscribe el nombre o el oficio. Por ejemplo: «Electricista» o «Pintor Juan».",
  );
  await processUpdate(message(CARLOS, { text: "electricista" }));
  assertStringIncludes(lastText(), "<b>Trabajador nuevo: Electricista</b>\n¿Cuánto se le paga por semana?");
  assertEquals(buttons(), ["No cobra por semana|pag:nw", "Cancelar|pag:x"]);
  await processUpdate(message(CARLOS, { text: "280 mil" }));
  assertStringIncludes(lastText(), "Por semana: $280.000.\n¿Y una semana con festivo?");
  assertEquals(buttons(), ["Lo mismo: $280.000|pag:nf", "Cancelar|pag:x"]);
  await processUpdate(message(CARLOS, { text: "240 mil" }));
  assertStringIncludes(lastText(), "Por semana: $280.000; con festivo: $240.000.");
  assert(buttons().includes("Materiales de obra y pintura|pag:nc:8"));
  assert(buttons().includes("No cuenta en los 12 M|pag:nc:no"));
  assert(!buttons().some((b) => b.startsWith("Pagado antes")));
  assertEquals(rowsOf("Trabajadores").length, 8); // nada escrito todavía
  await processUpdate(tap(CARLOS, "pag:nc:8"));
  const nuevo = rowsOf("Trabajadores").at(-1)!;
  assertEquals(
    [nuevo.nombre, nuevo.pago_semanal, nuevo.pago_semana_festivo, nuevo.capitulo, nuevo.cuenta_12M],
    ["Electricista", 280000, 240000, "Materiales de obra y pintura", "sí"],
  );
  assertStringIncludes(lastText(), "✅ Agregué a Electricista a Trabajadores.\n\n<b>Pago a Electricista</b>");
  assertEquals(buttons()[0], "Semana 26–31 oct: $280.000|pag:s:0");
  await processUpdate(tap(CARLOS, "pag:oc"));
  await processUpdate(message(CARLOS, { text: "Instalación de tomas" }));
  assertStringIncludes(lastText(), "Concepto: Instalación de tomas\nEscribe el valor.");
  await processUpdate(message(CARLOS, { text: "90 mil" }));
  await processUpdate(tap(CARLOS, "pag:m:0"));
  assertStringIncludes(lastText(), "Capítulo: Materiales de obra y pintura\nCuenta en los 12 M: sí");
  await processUpdate(tap(CARLOS, "pag:ok"));
  assertEquals(
    [rowsOf("Pagos").at(-1)!.a_quien, rowsOf("Pagos").at(-1)!.medio, rowsOf("Pagos").at(-1)!.cuenta_12M],
    ["Electricista", "Efectivo", "sí"],
  );

  // Sale en el menú; uno que ya existe no se repite; uno sin pago semanal y fuera de los 12 M.
  await processUpdate(message(CARLOS, { text: "/pago" }));
  assert(buttons().includes("Electricista|pag:w:8"));
  await processUpdate(tap(CARLOS, "pag:new"));
  await processUpdate(message(CARLOS, { text: "ALBAÑIL" }));
  assertStringIncludes(lastText(), "Albañil ya estaba en la lista.\n\n<b>Pago a Albañil</b>");
  await processUpdate(tap(CARLOS, "pag:menu"));
  await processUpdate(tap(CARLOS, "pag:new"));
  await processUpdate(message(CARLOS, { text: "Ayudante" }));
  await processUpdate(tap(CARLOS, "pag:nw"));
  assertStringIncludes(lastText(), "Sin pago semanal.");
  await processUpdate(tap(CARLOS, "pag:nc:no"));
  assertEquals(rowsOf("Trabajadores").length, 10);
  assertEquals(rowsOf("Trabajadores").at(-1)!.cuenta_12M, "no");
  assertEquals(buttons().slice(0, 2), ["Adelanto|pag:ad", "Otro concepto|pag:oc"]);
  await processUpdate(tap(CARLOS, "pag:ad"));
  await processUpdate(message(CARLOS, { text: "50 mil" }));
  await processUpdate(tap(CARLOS, "pag:m:0"));
  const preview = lastText();
  assertStringIncludes(preview, "A quién: Ayudante\nConcepto: Adelanto\nValor: $50.000");
  assertStringIncludes(preview, "Cuenta en los 12 M: no");
  assert(!preview.includes("Capítulo") && !preview.includes("residente"));
  await processUpdate(tap(CARLOS, "pag:ok"));
  assertEquals(rowsOf("Pagos").at(-1)!.cuenta_12M, "no");
});

Deno.test("menú: reponer caja menor con lo de las facturas sin reponer", async () => {
  await resetSheet();
  clearSent();
  addExpense({ fecha: "2026-10-29", proveedor: "Depósito", valor: 35000, medio_pago: "caja menor", cuenta_12M: "sí" });
  await processUpdate(message(CARLOS, { text: "/pago" }));
  await processUpdate(tap(CARLOS, "pag:rep"));
  assertEquals(
    lastText(),
    "<b>Reposición de caja menor</b>\nFacturas sin reponer: $35.000.\nToca el valor o escribe otro.",
  );
  assertEquals(buttons(), ["Reponer $35.000|pag:rv", "Cancelar|pag:x"]);
  await processUpdate(tap(CARLOS, "pag:rv"));
  assertEquals(lastText(), "<b>Reposición de caja menor</b>\nValor: $35.000\n¿Por qué medio?");
  await processUpdate(tap(CARLOS, "pag:m:0"));
  assertStringIncludes(lastText(), "<b>Reposición de caja menor</b>\nValor: $35.000\nMedio: Efectivo");
  await processUpdate(tap(CARLOS, "pag:ok"));
  const pago = rowsOf("Pagos").at(-1)!;
  assertEquals([pago.a_quien, pago.concepto, pago.valor, pago.cuenta_12M], [
    "Caja menor",
    "Reposición de caja menor",
    35000,
    "no",
  ]);
  assertStringIncludes(lastText(), "Guardé la reposición de $35.000.");
});

Deno.test("Marcar H2 cumplido: criterio, cambiar fecha y guardar", async () => {
  await resetSheet();
  clearSent();
  const calls = gemini.calls.length;
  await processUpdate(message(CARLOS, { text: "Marcar H2 cumplido" }));
  assertEquals(gemini.calls.length, calls); // sin Gemini
  assertStringIncludes(lastText(), "<b>Marcar H2 cumplido</b>\nH2 Cocina en obra gris\nCriterio: Redes de cocina");
  assertStringIncludes(lastText(), "Fecha de cumplido: sáb 31 oct");
  await processUpdate(tap(CARLOS, "hit:f"));
  await processUpdate(message(CARLOS, { text: "ayer" }));
  assertStringIncludes(lastText(), "Fecha de cumplido: vie 30 oct");
  await processUpdate(tap(CARLOS, "hit:ok"));
  assertEquals(lastText(), "✅ H2 cumplido el vie 30 oct.");
  assertEquals(rowsOf("Hitos").find((r) => r.hito === "H2")!.fecha_cumplido, "2026-10-30");

  await processUpdate(message(BROTHER, { text: "marcar h3 cumplido" }));
  assertEquals(lastText(), "Los hitos los marca Carlos.");
});

Deno.test("preguntas: solo las pestañas del tema, «Dato de la hoja» y dinero negado al hermano", async () => {
  await resetSheet();
  clearSent();
  // 1. Carlos: dinero, por privado.
  gemini.replies.push(question(["presupuesto"], true), { answer: "Quedan $12.000.000 de los 12 M." });
  await processUpdate(message(CARLOS, { text: "¿cuánto queda de los 12 M?" }));
  assertEquals(lastText(), "Quedan $12.000.000 de los 12 M.\n\n<i>Dato de la hoja, 10:00</i>");
  const data = gemini.calls.at(-1)!.body.contents[0].parts[0].text as string;
  assertStringIncludes(data, "Disponible de los 12 M: $12.000.000 de $12.000.000.");
  assertStringIncludes(data, "## Presupuesto");
  assert(!data.includes("## Tareas"));

  // 2. El hermano: cronograma, sí.
  gemini.replies.push(question(["cronograma"]), { answer: "• 00 Triple A\n• 02 Demoler parte alta del muro" });
  await processUpdate(message(BROTHER, { text: "¿qué toca esta semana?" }));
  assertStringIncludes(lastText(), "• 00 Triple A\n• 02 Demoler parte alta del muro\n\n<i>Dato de la hoja, 10:00</i>");
  const week = gemini.calls.at(-1)!.body.contents[0].parts[0].text as string;
  assertStringIncludes(week, "Semana 1 de obra (lun 26 oct – sáb 31 oct).");
  assertStringIncludes(week, "Tareas de esta semana sin terminar: 00, 01, 02");
  assertStringIncludes(week, "2026-10-26");
  assert(!week.includes("## Pagos"));

  // 3. El hermano: dinero, no (hermano_ve_dinero = no). No gasta la segunda llamada a Gemini.
  gemini.replies.push(question(["pagos"], true));
  const calls = gemini.calls.length;
  await processUpdate(message(BROTHER, { text: "¿cuánto se le ha pagado al albañil?" }));
  assertEquals(lastText(), "Eso lo ve solo Carlos.");
  assertEquals(gemini.calls.length, calls + 1);

  // Los hitos sí, pero sin valores.
  gemini.replies.push(question(["hitos"]), { answer: "El H3 es el sáb 21 nov." });
  await processUpdate(message(BROTHER, { text: "¿cuándo es el H3?" }));
  const milestones = gemini.calls.at(-1)!.body.contents[0].parts[0].text as string;
  assertStringIncludes(milestones, "hito | nombre | fecha_estimada | criterio | fecha_cumplido | nota");
  assert(!milestones.includes("700000"));
});

Deno.test("por privado: lo que no es pago ni pregunta, y el pago del hermano", async () => {
  await resetSheet();
  clearSent();
  gemini.replies.push(read({ kind: "otro" }));
  await processUpdate(message(CARLOS, { text: "hola" }));
  assertStringIncludes(lastText(), "No entendí. Por aquí puedes hacer una pregunta de la obra");
  gemini.replies.push(read());
  await processUpdate(message(BROTHER, { text: "le pagué al albañil" }));
  assertEquals(lastText(), "Los pagos los registra Carlos.");
  assertEquals(rowsOf("Pagos").length, 3);
});

function addExpense(values: Record<string, unknown>) {
  const headers = sheet.Gastos[0] as string[];
  sheet.Gastos.push(headers.map((h) => values[h] ?? ""));
}

Deno.test("si Telegram pide esperar (429), el bot espera y la respuesta igual llega", async () => {
  await resetSheet();
  clearSent();
  gemini.replies.push(question(["presupuesto"], true), { answer: "Quedan $12.000.000 de los 12 M." });
  // La primera llamada a Telegram (el «Un momento…») recibe un 429.
  telegramFlood.times = 1;
  const before = sent.length;
  await processUpdate(message(CARLOS, { text: "¿cuánto queda de los 12 M?" }));
  assertEquals(sent.slice(before).filter((e) => e.method === "sendMessage")[0].params.text, "Un momento…");
  assertEquals(lastText(), "Quedan $12.000.000 de los 12 M.\n\n<i>Dato de la hoja, 10:00</i>");
  assertEquals(telegramFlood.times, 0);
});
