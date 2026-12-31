import { z } from "zod";
import { SourceError } from "../domain/errors.ts";
import type { Secret, SecretField } from "../domain/secret.ts";

const extraField = z.object({
  name: z.string(),
  /** { "Hidden": "…" }, { "Text": "…" }, { "Totp": "…" } or { "Timestamp": 0 } */
  content: z.record(z.string(), z.unknown()),
});

const itemContent = z.object({
  Login: z.object({ email: z.string(), username: z.string(), password: z.string() }).optional(),
  Custom: z
    .object({
      sections: z.array(
        z.object({ section_name: z.string(), section_fields: z.array(extraField) }),
      ),
    })
    .optional(),
});

/** Subset of `pass-cli item list --show-secrets --output json` that the bridge relies on. */
const itemList = z.object({
  items: z.array(
    z.object({
      state: z.string(),
      folder_id: z.string().nullish(),
      content: z.object({
        title: z.string(),
        note: z.string(),
        content: itemContent,
        extra_fields: z.array(extraField),
      }),
    }),
  ),
  /** Missing when the CLI failed to read the folders: it does not report an error. */
  folders: z
    .array(
      z.object({
        folder_id: z.string(),
        folder_name: z.string(),
        parent_id: z.string().nullable(),
      }),
    )
    .optional(),
});

type ItemList = z.infer<typeof itemList>;
type Item = ItemList["items"][number];
type Folder = NonNullable<ItemList["folders"]>[number];

const invalid = (message: string) => new SourceError("invalid_response", message);

const folderPath = (folderId: string, folders: ReadonlyMap<string, Folder>): string[] => {
  const path: string[] = [];
  const visited = new Set<string>();
  for (let id: string | null = folderId; id !== null; ) {
    const folder = folders.get(id);
    if (!folder || visited.has(id)) throw invalid("An item's folder could not be resolved");
    visited.add(id);
    path.unshift(folder.folder_name);
    id = folder.parent_id;
  }
  return path;
};

/** TOTP fields are left out on purpose. */
const customFields = (fields: z.infer<typeof extraField>[], prefix = ""): SecretField[] =>
  fields.flatMap(({ name, content }) => {
    const value = content.Hidden ?? content.Text ?? content.Timestamp;
    return typeof value === "string" || typeof value === "number"
      ? [{ name: `${prefix}${name}`, value: String(value) }]
      : [];
  });

const fieldsOf = ({ content }: Item): SecretField[] => {
  const login = content.content.Login;
  const builtIn = {
    username: login?.username,
    password: login?.password,
    email: login?.email,
    note: content.note,
  };
  return [
    ...Object.entries(builtIn).flatMap(([name, value]) => (value ? [{ name, value }] : [])),
    ...customFields(content.extra_fields),
    ...(content.content.Custom?.sections ?? []).flatMap((section) =>
      customFields(
        section.section_fields,
        section.section_name === "" ? "" : `${section.section_name}.`,
      ),
    ),
  ];
};

/** Errors never quote the input: it contains the secrets. */
export const parseItemList = (stdout: string): Secret[] => {
  let json: unknown;
  try {
    json = JSON.parse(stdout);
  } catch {
    throw invalid("pass-cli did not return valid JSON");
  }
  const parsed = itemList.safeParse(json);
  if (!parsed.success) {
    const paths = parsed.error.issues.map((issue) => issue.path.join("."));
    throw invalid(`Unexpected pass-cli output at: ${paths.join(", ") || "root"}`);
  }

  const folders = new Map(parsed.data.folders?.map((folder) => [folder.folder_id, folder]));
  return parsed.data.items
    .filter((item) => item.state === "Active")
    .map((item) => ({
      path: [...(item.folder_id ? folderPath(item.folder_id, folders) : []), item.content.title],
      fields: fieldsOf(item),
    }));
};
