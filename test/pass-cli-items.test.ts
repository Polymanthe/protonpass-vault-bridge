import { describe, expect, test } from "bun:test";
import { parseItemList } from "../src/adapters/pass-cli-items.ts";

const item = (overrides: Record<string, unknown> = {}, content: Record<string, unknown> = {}) => ({
  state: "Active",
  content: { title: "app", note: "", content: { Note: null }, extra_fields: [], ...content },
  ...overrides,
});
const parse = (items: unknown[], folders?: unknown[]) =>
  parseItemList(JSON.stringify({ items, folders }));
const folder = (folder_id: string, folder_name: string, parent_id: string | null = null) => ({
  folder_id,
  folder_name,
  parent_id,
});

describe("fields", () => {
  test("exposes a login's built-in fields when filled in, with the note and custom fields", () => {
    const login = {
      email: "",
      username: "admin",
      password: "pw",
      urls: [],
      totp_uri: "otpauth://x",
    };
    const [secret] = parse([
      item(
        {},
        {
          note: "a note",
          content: { Login: login },
          extra_fields: [{ name: "KEY", content: { Hidden: "" } }],
        },
      ),
    ]);
    expect(secret?.fields).toEqual([
      { name: "username", value: "admin" },
      { name: "password", value: "pw" },
      { name: "note", value: "a note" },
      { name: "KEY", value: "" },
    ]);
  });

  test("exposes text, hidden and timestamp fields, but not TOTP", () => {
    const [secret] = parse([
      item(
        {},
        {
          extra_fields: [
            { name: "T", content: { Text: "text" } },
            { name: "H", content: { Hidden: "hidden" } },
            { name: "D", content: { Timestamp: 1783029600 } },
            { name: "O", content: { Totp: "otpauth://totp/x" } },
          ],
        },
      ),
    ]);
    expect(secret?.fields).toEqual([
      { name: "T", value: "text" },
      { name: "H", value: "hidden" },
      { name: "D", value: "1783029600" },
    ]);
  });

  test("prefixes the fields of a custom item's sections, as pass-cli does", () => {
    const section_fields = [{ name: "KEY", content: { Hidden: "1" } }];
    const [secret] = parse([
      item(
        {},
        {
          content: {
            Custom: {
              sections: [
                { section_name: "Staging", section_fields },
                { section_name: "", section_fields },
              ],
            },
          },
        },
      ),
    ]);
    expect(secret?.fields.map(({ name }) => name)).toEqual(["Staging.KEY", "KEY"]);
  });

  test("keeps duplicate fields for the domain to detect", () => {
    const extra_fields = [
      { name: "A", content: { Text: "1" } },
      { name: "A", content: { Text: "2" } },
    ];
    expect(parse([item({}, { extra_fields })])[0]?.fields).toHaveLength(2);
  });
});

describe("items", () => {
  test("ignores trashed items", () => {
    expect(parse([item({ state: "Trashed" })])).toEqual([]);
  });

  test("resolves nested folders", () => {
    const folders = [folder("2", "web", "1"), folder("1", "apps")];
    expect(parse([item({ folder_id: "2" })], folders)[0]?.path).toEqual(["apps", "web", "app"]);
  });
});

describe("invalid output", () => {
  test.each([
    ["the folders are missing", undefined],
    ["the folder is unknown", [folder("2", "other")]],
    ["the parent folder is unknown", [folder("1", "apps", "9")]],
    ["folders form a loop", [folder("1", "a", "2"), folder("2", "b", "1")]],
  ])("rejects an item in a folder when %s", (_, folders) => {
    expect(() => parse([item({ folder_id: "1" })], folders)).toThrow("could not be resolved");
  });

  test.each(["", "not json", "null", "[]", '{"items":[{}]}'])("rejects %j", (stdout) => {
    expect(() => parseItemList(stdout)).toThrow(
      expect.objectContaining({ kind: "invalid_response" }),
    );
  });
});
