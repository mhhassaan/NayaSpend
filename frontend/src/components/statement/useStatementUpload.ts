import { useCallback, useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { apiClient } from "../../api/client";
import { ApiError, errorText } from "../../api/errors";
import { showError } from "../index";
import { checkFile, plural, type Filter, type Preview, type Problem, type UndoResult, type UploadResult } from "./model";

// The upload flow, one state machine:
//   idle -> reading (instant check in the browser, then the dry run on the server) -> preview | error
//   preview -> importing (sending, then adding and matching: one request) -> done | error
//   done -> Undo (DELETE /statements/:fileRef) -> preview again
// Nothing is written until Add is pressed. The dry run uses the same server code as the real upload, so the counts match.

export type Phase = "idle" | "reading" | "error" | "preview" | "importing" | "done";
const UNDO_TOAST = "statement-undo";
const UNDO_MS = 10000;

async function post(file: File, dryRun: boolean): Promise<unknown> {
  // Hono's RPC client builds the multipart body itself from a plain object (a ready-made FormData comes out empty).
  const args = dryRun ? { form: { file }, query: { dryRun: "1" } } : { form: { file } };
  const res = await (apiClient.statements.$post as (a: unknown) => Promise<Response>)(args);
  if (!res.ok) throw await ApiError.fromResponse(res);
  return res.json();
}

export function useStatementUpload() {
  const qc = useQueryClient();
  const [phase, setPhase] = useState<Phase>("idle");
  const [file, setFile] = useState<File | null>(null);
  const [rowsInFile, setRowsInFile] = useState(0);
  const [problem, setProblem] = useState<(Problem & { retry?: "check" | "add" }) | null>(null);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [filter, setFilter] = useState<Filter>("all");
  const [result, setResult] = useState<UploadResult | null>(null);
  const [stage, setStage] = useState<0 | 1>(0);
  const [undoing, setUndoing] = useState(false);
  const run = useRef(0);
  const phaseRef = useRef<Phase>("idle");
  const fileRef = useRef<File | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  phaseRef.current = phase;
  fileRef.current = file;
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);

  const refreshLists = useCallback(() => { void qc.invalidateQueries({ queryKey: ["transactions"] }); }, [qc]);

  const reset = useCallback(() => {
    run.current++;
    if (timer.current) clearTimeout(timer.current);
    setPhase("idle"); setFile(null); setProblem(null); setPreview(null); setFilter("all"); setResult(null); setUndoing(false);
  }, []);

  /** The dry run: what would adding this file do. */
  const check = useCallback(async (f: File, id: number) => {
    setPhase("reading");
    try {
      const data = (await post(f, true)) as Preview;
      if (id !== run.current) return;
      setPreview(data); setFilter("all"); setPhase("preview");
    } catch (err) {
      if (id !== run.current) return;
      setProblem({ code: "server", title: "We couldn't check this file", body: errorText(err as Error), fix: "Nothing was added. Try again, or choose the file again.", retry: "check" });
      setPhase("error");
    }
  }, []);

  const ingest = useCallback(async (f: File) => {
    if (phaseRef.current === "importing") { toast("Wait for this upload to finish first."); return; }
    const id = ++run.current;
    setFile(f); setProblem(null); setPreview(null); setResult(null); setFilter("all"); setPhase("reading");
    const checked = await checkFile(f);
    if (id !== run.current) return;
    if ("problem" in checked) { setProblem(checked.problem); setPhase("error"); return; }
    setRowsInFile(checked.reading.rows);
    await check(f, id);
  }, [check]);

  const undo = useCallback(async (ref: string, name: string) => {
    toast.dismiss(UNDO_TOAST);
    setUndoing(true);
    try {
      const res = await apiClient.statements[":fileRef"].$delete({ param: { fileRef: ref } });
      if (!res.ok) throw await ApiError.fromResponse(res);
      const out = (await res.json()) as UndoResult;
      refreshLists();
      toast(out.kept ? `Removed ${plural(out.removed, "transaction", "transactions")}. ${plural(out.kept, "row", "rows")} you have already changed ${out.kept === 1 ? "stays" : "stay"}.` : `Undone. Nothing from ${name} is in NayaSpend.`, { duration: 6000 });
      const f = fileRef.current;
      if (f && f.name === name) { const id = ++run.current; setResult(null); await check(f, id); }
    } catch (err) {
      showError(errorText(err as Error));
    } finally {
      setUndoing(false);
    }
  }, [check, refreshLists]);

  const commit = useCallback(async () => {
    const f = fileRef.current;
    if (!f || phaseRef.current === "importing") return;
    const id = ++run.current;
    setPhase("importing"); setStage(0);
    // fetch cannot report upload progress, so the first part is an estimate from the file size; the second part waits for the answer.
    timer.current = setTimeout(() => setStage(1), Math.min(4000, 700 + (f.size / 1048576) * 500));
    try {
      const data = (await post(f, false)) as UploadResult;
      if (timer.current) clearTimeout(timer.current);
      refreshLists();
      toast(`Added ${plural(data.added, "transaction", "transactions")} from ${f.name}`, { id: UNDO_TOAST, duration: UNDO_MS, action: { label: "Undo", onClick: () => void undo(data.fileRef, f.name) } });
      if (id !== run.current) return;
      setResult(data); setPhase("done");
    } catch (err) {
      if (timer.current) clearTimeout(timer.current);
      if (id !== run.current) return;
      setProblem({ code: "server", title: "The upload didn't finish", body: errorText(err as Error), fix: "Try again. Rows that were already added are skipped, never added twice.", retry: "add" });
      setPhase("error");
    }
  }, [refreshLists, undo]);

  const retry = useCallback(() => {
    const f = fileRef.current;
    if (!f || !problem) return;
    if (problem.retry === "add") void commit();
    else { const id = ++run.current; setProblem(null); void check(f, id); }
  }, [check, commit, problem]);

  return { phase, file, rowsInFile, problem, preview, filter, setFilter, result, stage, undoing, ingest, commit, undo, retry, reset };
}
