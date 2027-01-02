import { useState } from 'react';
import { Button } from './ui';

/* Lets the operator save the same value as API_TOKEN. The field is a password
 * input so the token is not shown in clear text. */
export function ApiTokenField({
  saved,
  onSave,
}: {
  saved: string;
  onSave: (token: string) => void;
}) {
  const [draft, setDraft] = useState(saved);
  const next = draft.trim();
  const dirty = next !== saved;

  return (
    <form
      className="flex items-center gap-1.5"
      onSubmit={(event) => {
        event.preventDefault();
        if (dirty) onSave(next);
      }}
    >
      <label className="flex items-center gap-1.5 text-[11px] text-ink-muted" title="Same value as API_TOKEN. Stored only in this browser.">
        Token
        <input
          type="password"
          name="api-token"
          autoComplete="off"
          spellCheck={false}
          value={draft}
          placeholder={saved ? 'saved' : 'unset'}
          aria-label="API token"
          onChange={(event) => setDraft(event.target.value)}
          className="w-28 rounded-lg border border-hairline bg-surface-0 px-2 py-1 text-[12px] text-ink outline-none placeholder:text-ink-muted focus:border-[color:var(--series-gpu)]"
        />
      </label>
      <Button type="submit" disabled={!dirty}>
        {dirty && !next ? 'Clear' : 'Save'}
      </Button>
    </form>
  );
}
