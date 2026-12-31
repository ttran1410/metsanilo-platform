"use client";

import { useState } from "react";
import { AdminNote } from "../../ui/admin-messages";
import { AdminConfirmDialog } from "../../ui/primitives";
import { botFailure, removeAnswer, saveAnswer, type AnswerItem, type BotFailure } from "./bot-requests";

type Props = { /** As the list has it now, so another try after a colleague's change uses the new version. */ answer: AnswerItem; onDone: () => void; onFailed: () => void; onClose: () => void };

function Ask({ title, description, confirmLabel, destructive, failed, run, onDone, onFailed, onClose }: Omit<Props, "answer"> & { title: string; description: string; confirmLabel: string; destructive?: boolean; /** What did not happen. */ failed: string; run: () => Promise<unknown> }) {
  const [failure, setFailure] = useState<BotFailure | null>(null);
  async function confirm() {
    setFailure(null);
    try { await run(); } catch (error) { setFailure(botFailure(error, failed)); return onFailed(); }
    onDone();
  }
  return <AdminConfirmDialog open title={title} description={description} confirmLabel={confirmLabel} destructive={destructive} onCancel={onClose} onConfirm={confirm}>
    {failure && <AdminNote kind="blocking-error" title={failure.title} text={failure.text} supportId={failure.supportId} />}
  </AdminConfirmDialog>;
}

export const OriginalDialog = ({ answer, ...props }: Props) => <Ask {...props} title="Use the original text?" description="Your text is removed in both languages. Your added words stay." confirmLabel="Use the original text" failed="Not changed." run={() => saveAnswer(answer, { original: true })} />;
export const DeleteAnswerDialog = ({ answer, ...props }: Props) => <Ask {...props} title="Delete this answer?" description="The bot stops using it at once. This cannot be undone." confirmLabel="Delete" destructive failed="Not deleted." run={() => removeAnswer(answer)} />;
