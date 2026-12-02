/**
 * The READER RULE for a codex-backup envelope entry, and `LibraryArea`'s
 * download routing built on it.
 *
 * WHY THIS FILE EXISTS. `downloadEntry` turns tags into a decrypt decision,
 * and it knew exactly one procedure: §3's account encryption (re-derive the
 * `Codex-Encryptor` account's bitstring, `deriveAccountAesKey`, strip the IV,
 * AES-GCM). A codex-backup upload is ciphertext under a completely different
 * procedure (§4's dual-DEK envelope, unlocked by the Master Seed or Standard
 * Apollo bitstring, never by an account key), so BOTH of that decision's
 * branches are wrong for it: the "public" branch hands over the raw opaque
 * blob as though it were the user's plaintext codex, and the "encrypted"
 * branch fails with a message about a missing encryptor account — misleading
 * about what the item even is.
 *
 * THE RULE, and why it is keyed on the procedure stamp rather than on
 * `Codex-Encrypted`: `Codex-Backup-Encryption-Version` present ⇒ these bytes
 * are §4 ciphertext, WHATEVER `Codex-Encrypted` says. That ordering is what
 * keeps ALREADY-POSTED blobs interpretable: they carry the stale
 * `Codex-Encrypted: "false"` from before the marker fix, they can never be
 * re-tagged, and they have carried this procedure stamp since the envelope
 * shipped. Both tag shapes are therefore pinned below, deliberately.
 *
 * REACHABILITY, stated honestly: `LibraryArea` EXCLUDES
 * `Codex-Category: codex-backup` from its own list (`buildCategorySections`
 * — the Codex tab's `CodexBackupHistoryArea` owns that view), so a
 * normally-tagged backup does not reach the download button there TODAY. That
 * is a tab-layout decision, not a safety boundary: the permanent-data
 * contract is that a READER behaves correctly from the tags, not from which
 * tab happens to filter what. The routing is therefore pinned as a pure
 * function, and the DOM case below uses an entry that does reach the button
 * (backup stamp present, category tag absent — the tag-loss shape) to prove
 * the refusal is actually wired, not merely defined.
 *
 * This file does NOT build restore wiring (separate, owner-gated work): it
 * pins a precise REFUSAL, the honest behaviour for a button that cannot do
 * the job.
 */

import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, within, waitFor, cleanup, fireEvent } from "@testing-library/react";
import {
  TAG_CODEX_BACKUP_ENCRYPTION_VERSION,
  CODEX_BACKUP_ENCRYPTION_VERSION_CURRENT,
  CODEX_ENCRYPTION_VERSION_CURRENT,
  TAG_CODEX_ENCRYPTED,
  TAG_CODEX_ENCRYPTOR,
  TAG_CODEX_ENCRYPTION_VERSION,
  TAG_CODEX_CATEGORY,
  type Tag,
} from "@ancientpantheon/arweave-core";

import {
  LibraryArea,
  CANNOT_DOWNLOAD_BACKUP_ENVELOPE_MESSAGE,
  resolveDownloadRoute,
} from "../src/panel/LibraryArea";
import type { LibraryEntry } from "@ancientpantheon/codex-arweave/library";

const OWNER = "tzXauR_QBlPW3ZRey3xBzaiDqPqLfiqWk1SWmk2BjM4";
const HEALTHY_ENDPOINT = "https://healthy.example";
const ID_BACKUP = "bakBakBakBakBakBakBakBakBakBakBakBakBakBakB";
const ID_PUBLIC = "pubPubPubPubPubPubPubPubPubPubPubPubPubPubP";

const BACKUP_STAMP: Tag = {
  name: TAG_CODEX_BACKUP_ENCRYPTION_VERSION,
  value: CODEX_BACKUP_ENCRYPTION_VERSION_CURRENT,
};

/** The posted payload of a real backup: an opaque base64 blob. NOT JSON. */
const OPAQUE_BLOB_BYTES = new TextEncoder().encode(
  "Z3JvdW5kZWQtb3BhcXVlLWVkZWstY2lwaGVydGV4dC1ub3QtanNvbg==",
);

describe("resolveDownloadRoute — the one place tags decide which decrypt procedure (if any) applies", () => {
  it('routes an ALREADY-POSTED backup to the envelope route even though it says Codex-Encrypted: "false" — the procedure stamp overrides the stale marker, which is what keeps un-retaggable blobs interpretable', () => {
    expect(
      resolveDownloadRoute([
        { name: TAG_CODEX_CATEGORY, value: "codex-backup" },
        { name: TAG_CODEX_ENCRYPTED, value: "false" },
        BACKUP_STAMP,
      ]),
    ).toBe("backup-envelope");
  });

  it('routes a newly-posted backup (Codex-Encrypted: "true") to the same envelope route', () => {
    expect(
      resolveDownloadRoute([
        { name: TAG_CODEX_CATEGORY, value: "codex-backup" },
        { name: TAG_CODEX_ENCRYPTED, value: "true" },
        BACKUP_STAMP,
      ]),
    ).toBe("backup-envelope");
  });

  it("NO REGRESSION: an account-encrypted file still routes to the account procedure", () => {
    expect(
      resolveDownloadRoute([
        { name: TAG_CODEX_ENCRYPTED, value: "true" },
        { name: TAG_CODEX_ENCRYPTOR, value: "dalos:some-ouronet-address" },
        { name: TAG_CODEX_ENCRYPTION_VERSION, value: CODEX_ENCRYPTION_VERSION_CURRENT },
      ]),
    ).toBe("account-encrypted");
  });

  it("NO REGRESSION: a public file, and a file with no encryption tags at all, both route to public", () => {
    expect(resolveDownloadRoute([{ name: TAG_CODEX_ENCRYPTED, value: "false" }])).toBe("public");
    expect(resolveDownloadRoute([])).toBe("public");
  });
});

function makeEntry(overrides: Partial<LibraryEntry>): LibraryEntry {
  return {
    id: "id",
    owner: OWNER,
    itemId: "item",
    contentType: "application/json",
    status: "final",
    createdAt: 0,
    tags: [],
    ...overrides,
  };
}

function makePool() {
  return {
    getHealthSnapshot: () => [{ endpoint: HEALTHY_ENDPOINT, healthy: true, active: true }],
    getActiveEndpoint: () => HEALTHY_ENDPOINT,
    execute: vi.fn(),
  };
}

function makeDownloadFetchFn(bytes: Uint8Array): typeof fetch {
  return vi.fn(async () => ({
    // `permaweb-restore-findability` T2 extracted the download path's fetch
    // into `fetchArweaveBlob`, which checks `response.ok` before reading the
    // body — this fake must look like a real successful `Response`, not just
    // supply `arrayBuffer`.
    ok: true,
    status: 200,
    arrayBuffer: async () => bytes.slice().buffer,
  })) as unknown as typeof fetch;
}

/** The same browser-download capture idiom `e4-panel-library.test.tsx` uses. */
function stubBrowserDownload(): { blobs: Blob[]; restore: () => void } {
  const blobs: Blob[] = [];
  vi.stubGlobal("URL", {
    ...URL,
    createObjectURL: (blob: Blob) => {
      blobs.push(blob);
      return "blob:stub";
    },
    revokeObjectURL: () => {},
  });
  const clickSpy = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
  return {
    blobs,
    restore: () => {
      clickSpy.mockRestore();
      vi.unstubAllGlobals();
    },
  };
}

function makeProps(entry: LibraryEntry, fetchFn: typeof fetch) {
  return {
    owners: [OWNER],
    pool: makePool(),
    listLibrary: vi.fn(async (): Promise<LibraryEntry[]> => [entry]),
    openUrl: vi.fn((id: string) => `${HEALTHY_ENDPOINT}/${id}`),
    rebuildLibrary: vi.fn(async () => {}),
    fetchFn,
  };
}

beforeEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("LibraryArea — Download on an entry carrying the backup-envelope stamp", () => {
  it("refuses, surfaces a message naming the envelope, and hands the user NO file — never the raw opaque ciphertext under their codex's own filename", async () => {
    const fetchFn = makeDownloadFetchFn(OPAQUE_BLOB_BYTES);
    // Backup stamp present, `Codex-Category` absent — see this file's
    // REACHABILITY note. The guard must hold however the entry got here.
    const entry = makeEntry({
      id: ID_BACKUP,
      itemId: "my-codex-backup",
      tags: [{ name: TAG_CODEX_ENCRYPTED, value: "false" }, BACKUP_STAMP],
    });
    const capture = stubBrowserDownload();

    try {
      render(<LibraryArea {...makeProps(entry, fetchFn)} />);
      const item = (await screen.findAllByTestId("library-entry"))[0]!;

      fireEvent.click(within(item).getByTestId("library-download-button"));

      await waitFor(() =>
        expect(within(item).getByTestId("library-download-error")).toHaveTextContent(
          CANNOT_DOWNLOAD_BACKUP_ENVELOPE_MESSAGE,
        ),
      );
      expect(capture.blobs).toHaveLength(0);
    } finally {
      capture.restore();
    }
  });

  it("the refusal says what the item IS and what to do with it — never a decrypt error about a missing encryptor account, which is a different feature entirely", () => {
    expect(CANNOT_DOWNLOAD_BACKUP_ENVELOPE_MESSAGE).toMatch(/backup/i);
    expect(CANNOT_DOWNLOAD_BACKUP_ENVELOPE_MESSAGE).toMatch(/restore/i);
    expect(CANNOT_DOWNLOAD_BACKUP_ENVELOPE_MESSAGE).not.toMatch(/encryptor/i);
  });

  it("NO REGRESSION: an ordinary public entry (no backup stamp) still downloads its bytes exactly as before", async () => {
    const bytes = new TextEncoder().encode("an ordinary public file");
    const fetchFn = makeDownloadFetchFn(bytes);
    const entry = makeEntry({
      id: ID_PUBLIC,
      itemId: "item-public",
      contentType: "text/plain",
      tags: [{ name: TAG_CODEX_ENCRYPTED, value: "false" }],
    });
    const capture = stubBrowserDownload();

    try {
      render(<LibraryArea {...makeProps(entry, fetchFn)} />);
      const item = (await screen.findAllByTestId("library-entry"))[0]!;

      fireEvent.click(within(item).getByTestId("library-download-button"));

      await waitFor(() => expect(capture.blobs).toHaveLength(1));
      const downloaded = new Uint8Array(await capture.blobs[0]!.arrayBuffer());
      expect(Array.from(downloaded)).toEqual(Array.from(bytes));
      expect(within(item).queryByTestId("library-download-error")).not.toBeInTheDocument();
    } finally {
      capture.restore();
    }
  });
});
