import { describe, expect, test } from "bun:test";
import {
  resolveExternalAnnotationPages,
  type FetchJson,
} from "./external-pages";
import { parseManifest } from "./parser";

const SCENE = "https://example.org/scene";
const PAINTING_PAGE = "https://example.org/pages/painting";
const COMMENT_PAGE = "https://example.org/pages/comments";

const paintingPage = {
  id: PAINTING_PAGE,
  type: "AnnotationPage",
  items: [
    {
      id: "https://example.org/anno/model",
      type: "Annotation",
      motivation: ["painting"],
      body: { id: "https://example.org/model.glb", type: "Model" },
      target: { id: SCENE, type: "Scene" },
    },
  ],
};

const commentPage = {
  id: COMMENT_PAGE,
  type: "AnnotationPage",
  items: [
    {
      id: "https://example.org/anno/comment",
      type: "Annotation",
      motivation: ["commenting"],
      body: { type: "TextualBody", value: "A note" },
      target: {
        type: "SpecificResource",
        source: { id: SCENE, type: "Scene" },
        selector: [{ type: "PointSelector", x: 1, y: 2, z: 3 }],
      },
    },
  ],
};

const manifest = (scene: Record<string, unknown>) => ({
  id: "https://example.org/manifest",
  type: "Manifest",
  label: { none: ["External pages"] },
  items: [{ id: SCENE, type: "Scene", ...scene }],
});

/** Fetch stub serving the given documents; records every requested URL. */
const server = (documents: Record<string, unknown>) => {
  const requested: string[] = [];
  const fetchJson: FetchJson = async (url) => {
    requested.push(url);
    if (!(url in documents)) throw new Error("HTTP 404 Not Found");
    return structuredClone(documents[url]);
  };
  return { fetchJson, requested };
};

describe("resolveExternalAnnotationPages", () => {
  test("embeds referenced painting and comment pages, so the parser loads them", async () => {
    const input = manifest({
      items: [{ id: PAINTING_PAGE, type: "AnnotationPage" }],
      annotations: [{ id: COMMENT_PAGE, type: "AnnotationPage" }],
    });
    const { fetchJson } = server({
      [PAINTING_PAGE]: paintingPage,
      [COMMENT_PAGE]: commentPage,
    });
    const { manifest: resolved, warnings } =
      await resolveExternalAnnotationPages(input, fetchJson);

    expect(warnings).toEqual([]);
    const model = parseManifest(resolved);
    expect(model.models.map((m) => m.url)).toEqual([
      "https://example.org/model.glb",
    ]);
    expect(model.comments).toHaveLength(1);
    expect(model.comments[0].point).toEqual({ x: 1, y: 2, z: 3 });
    expect(
      model.warnings.some((w) => w.includes("External AnnotationPage")),
    ).toBe(false);
  });

  test("does not change the input and leaves embedded pages alone", async () => {
    const input = manifest({
      items: [paintingPage],
      annotations: [{ id: COMMENT_PAGE, type: "AnnotationPage" }],
    });
    const before = structuredClone(input);
    const { fetchJson, requested } = server({ [COMMENT_PAGE]: commentPage });
    const { manifest: resolved } = await resolveExternalAnnotationPages(
      input,
      fetchJson,
    );
    expect(input).toEqual(before);
    expect(requested).toEqual([COMMENT_PAGE]);
    expect((resolved as any).items[0].items[0]).toEqual(paintingPage);
  });

  test("accepts a single page object instead of a list", async () => {
    const input = manifest({
      annotations: { id: COMMENT_PAGE, type: "AnnotationPage" },
    });
    const { fetchJson } = server({ [COMMENT_PAGE]: commentPage });
    const { manifest: resolved } = await resolveExternalAnnotationPages(
      input,
      fetchJson,
    );
    expect(parseManifest(resolved).comments).toHaveLength(1);
  });

  test("fetches a page referenced twice only once", async () => {
    const input = manifest({
      items: [{ id: PAINTING_PAGE, type: "AnnotationPage" }],
      annotations: [{ id: PAINTING_PAGE, type: "AnnotationPage" }],
    });
    const { fetchJson, requested } = server({ [PAINTING_PAGE]: paintingPage });
    await resolveExternalAnnotationPages(input, fetchJson);
    expect(requested).toEqual([PAINTING_PAGE]);
  });

  test("resolves Manifest annotations and Canvas items as well", async () => {
    const canvasPage = "https://example.org/pages/canvas";
    const input = {
      ...manifest({ items: [paintingPage] }),
      annotations: [{ id: COMMENT_PAGE, type: "AnnotationPage" }],
    };
    input.items.push({
      id: "https://example.org/canvas",
      type: "Canvas",
      items: [{ id: canvasPage, type: "AnnotationPage" }],
    } as any);
    const { fetchJson, requested } = server({
      [COMMENT_PAGE]: commentPage,
      [canvasPage]: { id: canvasPage, type: "AnnotationPage", items: [] },
    });
    const { manifest: resolved, warnings } =
      await resolveExternalAnnotationPages(input, fetchJson);
    expect(warnings).toEqual([]);
    expect(requested.sort()).toEqual([canvasPage, COMMENT_PAGE].sort());
    expect((resolved as any).items[1].items[0].items).toEqual([]);
  });

  test("a page that cannot be loaded stays a reference, with a warning", async () => {
    const input = manifest({
      annotations: [{ id: COMMENT_PAGE, type: "AnnotationPage" }],
    });
    const { manifest: resolved, warnings } =
      await resolveExternalAnnotationPages(input, server({}).fetchJson);
    expect(warnings).toEqual([
      `External AnnotationPage ${COMMENT_PAGE} could not be loaded: Error: HTTP 404 Not Found`,
    ]);
    expect(parseManifest(resolved).warnings).toContain(
      `External AnnotationPage ${COMMENT_PAGE} was not loaded`,
    );
  });

  test("rejects a response that is not an AnnotationPage", async () => {
    const input = manifest({
      annotations: [{ id: COMMENT_PAGE, type: "AnnotationPage" }],
    });
    const { warnings } = await resolveExternalAnnotationPages(
      input,
      server({ [COMMENT_PAGE]: { type: "Manifest" } }).fetchJson,
    );
    expect(warnings).toEqual([
      `External AnnotationPage ${COMMENT_PAGE} is not an AnnotationPage with items`,
    ]);
  });

  test("keeps the referenced id and warns about a different id or further pages", async () => {
    const input = manifest({
      annotations: [{ id: COMMENT_PAGE, type: "AnnotationPage" }],
    });
    const served = {
      ...commentPage,
      id: "https://example.org/other",
      next: { id: "https://example.org/p2", type: "AnnotationPage" },
    };
    const { manifest: resolved, warnings } =
      await resolveExternalAnnotationPages(
        input,
        server({ [COMMENT_PAGE]: served }).fetchJson,
      );
    expect((resolved as any).items[0].annotations[0].id).toBe(COMMENT_PAGE);
    expect(warnings).toHaveLength(2);
    expect(warnings[0]).toContain("has the id https://example.org/other");
    expect(warnings[1]).toContain('"next"');
  });

  test("ignores pages without an HTTP(S) id and non-manifests", async () => {
    const { fetchJson, requested } = server({});
    const input = manifest({
      annotations: [
        { type: "AnnotationPage" },
        { id: "urn:x", type: "AnnotationPage" },
      ],
    });
    expect(
      (await resolveExternalAnnotationPages(input, fetchJson)).warnings,
    ).toEqual([]);
    expect(
      (await resolveExternalAnnotationPages({ type: "Collection" }, fetchJson))
        .manifest,
    ).toEqual({ type: "Collection" });
    expect(requested).toEqual([]);
  });
});
