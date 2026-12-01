/**
 * Loads referenced (external) AnnotationPages before parsing, so the synchronous parser sees
 * them as if they were embedded. Babylon-free; the caller provides the fetch function.
 *
 * An AnnotationPage counts as external when it has an HTTP(S) `id` but no `items`. Pages are
 * resolved in the places the importer reads: the first Scene's `items` and `annotations`,
 * the Manifest's `annotations` and the `items` of Canvases. Pages that cannot be loaded stay
 * as references (the parser then reports them as not loaded).
 */

type Json = Record<string, any>;

export type FetchJson = (url: string) => Promise<unknown>;

export interface ExternalPagesResult {
  /** Copy of the manifest with the loaded pages embedded */
  manifest: unknown;
  warnings: string[];
}

const isHttpUrl = (value: unknown): value is string =>
  typeof value === "string" && /^https?:\/\//i.test(value);

const isExternalPage = (value: unknown): value is Json =>
  !!value &&
  typeof value === "object" &&
  (value as Json)["type"] === "AnnotationPage" &&
  !Array.isArray((value as Json)["items"]) &&
  isHttpUrl((value as Json)["id"]);

/** The containers (object + key) holding AnnotationPage lists that the importer reads. */
const pageLists = (manifest: Json): Array<{ owner: Json; key: string }> => {
  const lists: Array<{ owner: Json; key: string }> = [
    { owner: manifest, key: "annotations" },
  ];
  const items = Array.isArray(manifest["items"])
    ? (manifest["items"] as Json[])
    : [];
  const scene = items.find((item) => item?.["type"] === "Scene");
  if (scene)
    lists.push(
      { owner: scene, key: "items" },
      { owner: scene, key: "annotations" },
    );
  for (const canvas of items.filter((item) => item?.["type"] === "Canvas")) {
    lists.push({ owner: canvas, key: "items" });
  }
  return lists;
};

export const resolveExternalAnnotationPages = async (
  input: unknown,
  fetchJson: FetchJson,
): Promise<ExternalPagesResult> => {
  const warnings: string[] = [];
  if (
    !input ||
    typeof input !== "object" ||
    (input as Json)["type"] !== "Manifest"
  ) {
    return { manifest: input, warnings };
  }
  const manifest = structuredClone(input) as Json;

  const slots = pageLists(manifest).flatMap(({ owner, key }) => {
    const value = owner[key];
    // A single page object instead of a list is normalised to a list.
    if (!value) return [];
    const list: unknown[] = Array.isArray(value) ? value : [value];
    owner[key] = list;
    return list
      .map((page, index) => ({ list, index, page }))
      .filter((slot): slot is { list: unknown[]; index: number; page: Json } =>
        isExternalPage(slot.page),
      );
  });

  // Each distinct page is fetched once, all in parallel.
  const loads = new Map<string, Promise<Json | undefined>>();
  const load = (id: string) => {
    if (!loads.has(id)) {
      loads.set(
        id,
        fetchJson(id).then(
          (loaded) => {
            const page = loaded as Json;
            if (
              !page ||
              page["type"] !== "AnnotationPage" ||
              !Array.isArray(page["items"])
            ) {
              warnings.push(
                `External AnnotationPage ${id} is not an AnnotationPage with items`,
              );
              return undefined;
            }
            if (page["id"] !== id) {
              warnings.push(
                `External AnnotationPage ${id} has the id ${page["id"]}, loaded anyway`,
              );
            }
            if (page["next"]) {
              warnings.push(
                `External AnnotationPage ${id}: further pages ("next") are not loaded`,
              );
            }
            return page;
          },
          (error) => {
            warnings.push(
              `External AnnotationPage ${id} could not be loaded: ${error}`,
            );
            return undefined;
          },
        ),
      );
    }
    return loads.get(id)!;
  };

  await Promise.all(
    slots.map(async ({ list, index, page }) => {
      const loaded = await load(page["id"]);
      // Keep the reference's id (it is what other resources point to).
      if (loaded) list[index] = { ...loaded, id: page["id"] };
    }),
  );

  return { manifest, warnings };
};
