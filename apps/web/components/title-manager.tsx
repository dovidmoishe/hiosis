"use client";
import { RegistryPolicy } from "./registry-policy";
import { useEffect, useState } from "react";
import {
  catalogueRequest as api,
  message,
  type Title,
} from "@/lib/catalogue-client";
import { Icon } from "./icons";

export function TitleManager() {
  const [titles, setTitles] = useState<Title[]>([]);
  const [total, setTotal] = useState(0);
  const [offset, setOffset] = useState(0);
  const [selected, setSelected] = useState<Title | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  async function load(page = 0) {
    const data = await api<{ items: Title[]; total: number }>(
      `manage?offset=${page}`,
    );
    setTitles(data.items);
    setSelected((previous) =>
      previous
        ? (data.items.find((t) => t.id === previous.id) ?? previous)
        : null,
    );
    setTotal(data.total);
    setOffset(page);
  }
  useEffect(() => {
    let active = true;
    api<{ items: Title[]; total: number }>("manage")
      .then((data) => {
        if (active) {
          setTitles(data.items);
          setTotal(data.total);
        }
      })
      .catch((e) => {
        if (active) setError(message(e));
      });
    return () => {
      active = false;
    };
  }, []);
  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const fields = new FormData(form);
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const input: Record<string, unknown> = Object.fromEntries(fields);
      for (const key of [
        "rosterMin",
        "rosterMax",
        "lineupSize",
        "requiredActiveMembers",
        "substitutes",
        "inviteHours",
        "transferHours",
      ])
        input[key] = Number(fields.get(key));
      input.activeTeamCapacity = fields.get("activeTeamCapacity")
        ? Number(fields.get("activeTeamCapacity"))
        : null;
      input.formats = fields.getAll("formats");
      if (selected) {
        input.id = selected.id;
        input.version = selected.version;
      }
      const title = await api<Title>("titles/save", input);
      setSelected(title);
      await load(offset);
      setNotice(
        title.state === "published" ? "Title published." : "Draft saved.",
      );
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="catalogue-workspace" aria-busy={busy}>
      {error && (
        <p className="auth-error" role="alert">
          {error}{" "}
          <button
            className="text-button"
            onClick={() => void load(offset).catch((e) => setError(message(e)))}
          >
            Try again
          </button>
        </p>
      )}
      {notice && (
        <p className="success-notice" role="status">
          {notice}
        </p>
      )}
      <div className="catalogue-grid">
        {titles.map((t) => (
          <button
            key={t.id}
            className="catalogue-card catalogue-select"
            disabled={busy}
            aria-pressed={selected?.id === t.id}
            onClick={() => {
              setSelected(t);
              setNotice("");
            }}
          >
            <strong>{t.name}</strong>
            <span>{t.state}</span>
          </button>
        ))}
      </div>
      <div className="catalogue-pagination">
        <button
          className="text-button"
          disabled={busy}
          onClick={() => setSelected(null)}
        >
          New title
          <Icon name="add" />
        </button>
        <button
          className="text-button"
          disabled={!offset || busy}
          onClick={() =>
            void load(offset - 20).catch((e) => setError(message(e)))
          }
        >
          Previous
        </button>
        <button
          className="text-button"
          disabled={offset + 20 >= total || busy}
          onClick={() =>
            void load(offset + 20).catch((e) => setError(message(e)))
          }
        >
          Next
        </button>
      </div>
      <section className="admin-panel">
        <h2>{selected ? `Edit ${selected.name}` : "Create a title"}</h2>
        {selected && (
          <RegistryPolicy
            key={`${selected.id}:${selected.version}`}
            id={selected.id}
            inactiveDays={selected.inactiveDays}
            warningDays={selected.warningDays}
          />
        )}
        <form
          key={`${selected?.id ?? "new"}-${selected?.version ?? 0}`}
          className="auth-fields"
          onSubmit={(e) => void submit(e)}
        >
          <fieldset className="title-fields">
            <legend>Title details</legend>
            <div className="catalogue-form-grid">
              <label>
                Title name
                <input
                  name="name"
                  required
                  maxLength={80}
                  defaultValue={selected?.name}
                />
              </label>
              <label>
                Slug
                <input
                  name="slug"
                  required
                  maxLength={80}
                  pattern="[a-z0-9]+(-[a-z0-9]+)*"
                  defaultValue={selected?.slug}
                />
              </label>
            </div>
            <label>
              Description
              <input
                name="description"
                maxLength={500}
                defaultValue={selected?.description ?? ""}
              />
            </label>
          </fieldset>
          <fieldset className="title-fields">
            <legend>Roster rules</legend>
            <div className="catalogue-form-grid">
              {[
                ["rosterMin", "Minimum roster", 1],
                ["rosterMax", "Maximum roster", 1],
                ["lineupSize", "Match lineup", 1],
                ["requiredActiveMembers", "Required active members", 1],
                ["substitutes", "Substitute limit", 0],
              ].map(([name, label, min]) => (
                <label key={name}>
                  {label}
                  <input
                    name={String(name)}
                    type="number"
                    min={min}
                    max={100}
                    step={1}
                    required
                    defaultValue={
                      selected ? Number(selected[name as keyof Title]) : min
                    }
                  />
                </label>
              ))}
              <label>
                Active team capacity
                <input
                  name="activeTeamCapacity"
                  type="number"
                  min={1}
                  max={100000}
                  step={1}
                  placeholder="Unlimited"
                  defaultValue={selected?.activeTeamCapacity ?? ""}
                />
              </label>
            </div>
            <p className="muted">
              Maximum roster = lineup + substitutes. Existing tournament rules
              keep their own versions.
            </p>
          </fieldset>
          <fieldset className="title-fields">
            <legend>Membership timing</legend>
            <div className="catalogue-form-grid">
              <label>
                Invitation expiry (hours)
                <input
                  name="inviteHours"
                  type="number"
                  min={1}
                  max={720}
                  required
                  defaultValue={selected?.inviteHours ?? 168}
                />
              </label>
              <label>
                Ownership offer expiry (hours)
                <input
                  name="transferHours"
                  type="number"
                  min={1}
                  max={168}
                  required
                  defaultValue={selected?.transferHours ?? 24}
                />
              </label>
            </div>
          </fieldset>
          <fieldset className="catalogue-formats">
            <legend>Permitted formats</legend>
            <label>
              <input
                name="formats"
                type="checkbox"
                value="single_elimination"
                defaultChecked={
                  !selected || selected.formats.includes("single_elimination")
                }
              />
              Single elimination
            </label>
            <label>
              <input
                name="formats"
                type="checkbox"
                value="placement_heats"
                defaultChecked={
                  !selected || selected.formats.includes("placement_heats")
                }
              />
              Placement heats
            </label>
          </fieldset>
          <fieldset className="title-fields">
            <legend>Publication decision</legend>
            <label>
              Publication
              <select
                name="publication"
                aria-label="Publication"
                defaultValue={
                  selected?.state === "published" ? "published" : "draft"
                }
              >
                <option value="draft">Save draft</option>
                <option value="published">Publish</option>
              </select>
            </label>
            <label>
              Reason
              <input name="reason" required minLength={8} maxLength={500} />
            </label>
          </fieldset>
          <button className="button" disabled={busy}>
            Save title
          </button>
        </form>
        {selected && selected.state !== "archived" && (
          <form
            className="auth-fields"
            onSubmit={async (e) => {
              e.preventDefault();
              const reason = new FormData(e.currentTarget).get("reason");
              setBusy(true);
              try {
                const next = await api<Title>("titles/archive", {
                  id: selected.id,
                  version: selected.version,
                  reason,
                });
                setSelected(next);
                await load(offset);
                setNotice("Title archived. Player history is preserved.");
                setError("");
              } catch (e) {
                setError(message(e));
              } finally {
                setBusy(false);
              }
            }}
          >
            <label>
              Archiving reason
              <input name="reason" required minLength={8} maxLength={500} />
            </label>
            <button className="text-button" disabled={busy}>
              Archive title
            </button>
          </form>
        )}
      </section>
    </section>
  );
}
