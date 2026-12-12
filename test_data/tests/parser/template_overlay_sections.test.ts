/**
 * ADL2 source templates carry their overlays as `template_overlay` sections
 * after the template's own sections. The parser keeps them on
 * TEMPLATE.overlays, the serializer writes them back, and flattening
 * resolves overlay references against them.
 */

import { assert, assertEquals } from "jsr:@std/assert@1";
import { ADL2Tokenizer } from "../../../parser/adl2_tokenizer.ts";
import { ADL2Parser } from "../../../parser/adl2_parser.ts";
import { ADL2Serializer } from "../../../generation/adl2_serializer.ts";
import { ArchetypeRepository } from "../../../parser/legacy/archetype_repository.ts";
import { flattenToOperationalTemplate } from "../../../am/util/flattening/template_flattener.ts";
import * as openehr_am from "../../../am/openehr_am.ts";

const DIR = new URL("../../adl2/template_export_123/", import.meta.url);
const TEMPLATE_FILE = "openEHR-EHR-COMPOSITION.t_demo_report.v1.0.0.adls";
const OVERLAY_IDS = [
  "openEHR-EHR-OBSERVATION.t_demo_lab.v1.0.0",
  "openEHR-EHR-CLUSTER.t_glucose.v1.0.0",
  "openEHR-EHR-CLUSTER.t_sodium.v1.0.0",
];

function parse(text: string) {
  return new ADL2Parser(new ADL2Tokenizer(text).tokenize()).parse();
}

function templateText(): string {
  return Deno.readTextFileSync(new URL(TEMPLATE_FILE, DIR));
}

function collectStrings(node: unknown, out: string[] = [], seen = new Set<unknown>()): string[] {
  if (node === null || typeof node !== "object" || seen.has(node)) return out;
  seen.add(node);
  for (const value of Object.values(node as Record<string, unknown>)) {
    if (typeof value === "string") out.push(value);
    else collectStrings(value, out, seen);
  }
  return out;
}

Deno.test("template_overlay - template file keeps its overlays", () => {
  const result = parse(templateText());
  assertEquals(result.kind, "template");
  assertEquals(result.errors, []);
  const template = result.template!;
  assertEquals(template.archetype_id?.value, "openEHR-EHR-COMPOSITION.t_demo_report.v1.0.0");
  // The template's own definition is not replaced by an overlay's.
  assertEquals(template.definition?.rm_type_name, "COMPOSITION");
  const overlays = template.overlays ?? [];
  assertEquals(overlays.map((o) => o.archetype_id?.value), OVERLAY_IDS);
  for (const overlay of overlays) {
    assert(overlay instanceof openehr_am.TEMPLATE_OVERLAY);
    assert(overlay.definition, "overlay has a definition");
    assert(overlay.parent_archetype_id?.value, "overlay has a specialisation parent");
  }
  assertEquals(overlays[1].definition?.rm_type_name, "CLUSTER");
});

Deno.test("template_overlay - a lone overlay parses as an archetype", () => {
  const text = templateText().split(/\n-{5,}[ \t]*\n/)[2];
  const result = parse(text);
  assertEquals(result.kind, "archetype");
  assert(result.archetype instanceof openehr_am.TEMPLATE_OVERLAY);
  assertEquals(result.archetype?.archetype_id?.value, OVERLAY_IDS[1]);
  assertEquals(result.archetype?.parent_archetype_id?.value, "openEHR-EHR-CLUSTER.analyte_demo.v1");
});

Deno.test("template_overlay - serializer writes template and overlays back", () => {
  const template = parse(templateText()).template!;
  const adl = new ADL2Serializer().serialize(template);
  assert(adl.startsWith("template"), adl.slice(0, 40));
  assertEquals(adl.match(/^template_overlay$/gm)?.length, OVERLAY_IDS.length);
  const again = parse(adl);
  assertEquals(again.kind, "template");
  assertEquals(again.template?.overlays?.map((o) => o.archetype_id?.value), OVERLAY_IDS);
});

Deno.test("template_overlay - flattening uses the template's own overlays", () => {
  const repo = new ArchetypeRepository();
  for (const f of Deno.readDirSync(DIR)) {
    if (f.name.endsWith(".adls") && f.name !== TEMPLATE_FILE) {
      repo.loadFile(f.name, Deno.readTextFileSync(new URL(f.name, DIR)));
    }
  }
  const template = parse(templateText()).template!;
  // The overlays are only in the template, not in the repository.
  assertEquals(repo.resolve(OVERLAY_IDS[1]), undefined);
  const opt = flattenToOperationalTemplate(template, repo);
  const strings = collectStrings(opt.definition);
  // DV_TEXT value constraint from the t_glucose overlay.
  assert(strings.includes("Glucose"), "t_glucose overlay was inlined");
  assert(strings.includes("openEHR-EHR-CLUSTER.analyte_demo.v1") ||
    strings.some((s) => s.startsWith("openEHR-EHR-CLUSTER.t_glucose")), "glucose root present");
});

Deno.test("template_overlay - repository registers a template's overlays", () => {
  const repo = new ArchetypeRepository();
  repo.loadFile(TEMPLATE_FILE, templateText());
  for (const id of OVERLAY_IDS) {
    assert(repo.resolve(id) instanceof openehr_am.TEMPLATE_OVERLAY, id);
  }
  assert(repo.resolve("openEHR-EHR-CLUSTER.t_glucose.v1"), "major-version reference resolves");
});
