/**
 * AddObservationalAccountModal — "Observe an account": the add-by-address
 * flow (design D6 of `docs/work/observational-ouronet-accounts/design.md`).
 *
 * Paste an Ouronet account address, optionally label it, confirm. The codex
 * then holds a row for an account it has NO key material for, tagged
 * `isObservational: true`.
 *
 * Three deliberate absences, each one a defect in the implementations this
 * replaces:
 *
 *  - NO "is it a smart account?" CONTROL (D6b). `IOuroAccount.isSmart` is
 *    non-optional, so an add-by-address flow has to put something there — and
 *    both the handoff and the consumer's own version wrote a placeholder
 *    `false` for a later chain sync to "repair". That is a lie for the whole
 *    window before the first sync, and smart accounts are exactly where a
 *    wrong answer routes signing down the wrong branch. The ADDRESS encodes
 *    it (`Σ.`/`Π.` are smart), so the store reads it off the prefix and this
 *    form never asks.
 *  - NO CHAIN READ. `guard`, `isActive` and `stoaChainLedger` arrive later, on
 *    the ordinary account-selector sync. Blocking the submit on a node round
 *    trip would make adding an account fail whenever the network does, for a
 *    write that is purely local.
 *  - NO SENTENCES OF ITS OWN. `parseOuronetAccountAddress`'s rejection
 *    `reason` and the store's `CodexInvalidAddressError` /
 *    `CodexObservationalClobberError` already carry complete, user-facing
 *    sentences. They are rendered VERBATIM into one slot, so a rejection
 *    cannot acquire two different spellings depending on whether this form or
 *    the store caught it.
 *
 * The clobber refusal is the one that matters: an address the codex already
 * holds SEED-DERIVED is refused (hazard H1), because replacing it would put a
 * keyless row where the only copy of that account's key material was.
 *
 * APOLLO (`₱.`/`Π.`) addresses are refused too, and this form used to
 * ADVERTISE them ("Will be observed as … on the APOLLO curve"). The
 * account-selector read is filtered to DALOS prefixes
 * (`useAccountChainData` — one unrecognised address fails the whole batch),
 * so an observed APOLLO row could never resolve its guard or its payment key:
 * it would tell the user "still reading from chain — not settled yet"
 * forever, never become patron-eligible, and could not even be selected
 * (`OuronetAccountsTab`'s `canSelect = !isApollo`). The policy lives in
 * `parseObservableOuronetAccountAddress`, which this form and the store
 * action BOTH call, so the live read and the refusal cannot disagree. A
 * seed-derived APOLLO account is unaffected, which is why the sentence names
 * the seed as the way in.
 */

import { useState } from "react";
import { Eye } from "lucide-react";
import { useOuroAccounts } from "../../hooks/index.js";
import { parseObservableOuronetAccountAddress } from "../../accounts/ouronetAddress.js";
import {
  CodexModalShell,
  ModalExecuteRow,
  ModalFeedback,
  modalLabel,
  modalInput,
} from "./CodexModalShell.js";

/** The user-facing sentence behind a rejected add.
 *
 *  `CodexInvalidAddressError` carries the validator's sentence as a named
 *  `reason` field as well as its `message` ("a `message` is conventionally
 *  loggable prose, while this one is the thing the user reads in the form"),
 *  so the named field is preferred where present. Everything else falls back
 *  to `message` — which is where `CodexObservationalClobberError` keeps its
 *  own complete sentence. */
function sentenceOf(err: unknown): string {
  const reason = (err as { reason?: unknown } | null)?.reason;
  if (typeof reason === "string" && reason.length > 0) return reason;
  if (err instanceof Error && err.message) return err.message;
  return String(err);
}

export function AddObservationalAccountModal({ onClose }: { onClose: () => void }) {
  const { addObservationalAccount } = useOuroAccounts();
  const [address, setAddress] = useState("");
  const [name, setName] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);

  // Live, on every keystroke — through the SAME validator the store action
  // runs, so the form can never accept a string the store would refuse (nor
  // refuse one it would accept). That includes the one POLICY rule the
  // add-by-address flow carries: an APOLLO (`₱.`/`Π.`) address parses, and is
  // refused, because the account-selector read is filtered to DALOS prefixes
  // (`useAccountChainData`) — so an observed APOLLO row could never resolve
  // its guard or payment key, would say "still reading from chain" forever,
  // and could not even be selected. This form used to ADVERTISE that case
  // ("…on the APOLLO curve") and accept it.
  const parsed = parseObservableOuronetAccountAddress(address);
  // Silent until the user has actually typed something: an empty field is not
  // a mistake yet, and "Enter an Ouronet account address." greeting a freshly
  // opened form is scolding, not guidance.
  const liveReason = address.trim().length > 0 && !parsed.ok ? parsed.reason : null;
  // A refusal the store raised outranks the live read, until the user edits
  // the address again (which clears it) — otherwise a clobber sentence would
  // vanish the instant React re-rendered over a still-valid address.
  const error = submitError ?? liveReason;

  const submit = async () => {
    if (!parsed.ok || submitting) return;
    setSubmitting(true);
    setSubmitError(null);
    try {
      await addObservationalAccount({ address, name: name.trim() || undefined });
      onClose();
    } catch (err) {
      setSubmitError(sentenceOf(err));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <CodexModalShell
      title="Observe an account"
      subtitle="Paste an Ouronet account address. The codex will hold a row for it with no key material — what you can do with it is decided by the keys this codex already holds, and by the chain."
      accent="#38bdf8"
      onClose={onClose}
      dialogTestId="add-observational-dialog"
      closeTestId="add-observational-close"
      footer={
        <ModalExecuteRow
          onCancel={onClose}
          onSubmit={() => void submit()}
          submitting={submitting}
          canSubmit={parsed.ok && !submitting}
          label="Observe account"
          accent="#38bdf8"
        />
      }
    >
      <label style={modalLabel}>
        Ouronet account address
        <input
          value={address}
          autoFocus
          spellCheck={false}
          placeholder="Ѻ.account-name"
          onChange={(e) => {
            setAddress(e.target.value);
            setSubmitError(null);
          }}
          style={{ ...modalInput, marginTop: 6 }}
        />
      </label>
      <label style={{ ...modalLabel, marginTop: 16 }}>
        Name (optional)
        <input
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="Defaults to the address"
          style={{ ...modalInput, marginTop: 6, fontFamily: "var(--codex-font, inherit)" }}
        />
      </label>
      {/* `Σ.` is the smart prefix — stated as information, never asked as a
          question (D6b): the kind is read off what was pasted. No curve is
          named: only DALOS addresses reach this line at all, since the
          validator above refuses APOLLO. It used to read "on the APOLLO
          curve" here, advertising a row that could never hydrate. */}
      {parsed.ok && (
        <p style={{ marginTop: 12, display: "flex", alignItems: "center", gap: 6, fontSize: 12, color: "#888" }}>
          <Eye size={14} />
          Will be observed as {parsed.isSmart ? "a SMART" : "a STANDARD"} account
          {" "}— read from its address.
        </p>
      )}
      <ModalFeedback error={error} requestKey={null} />
    </CodexModalShell>
  );
}

export default AddObservationalAccountModal;
