import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import { Textarea } from "@/components/ui/textarea";
import type { ShipCommitInput, ShipPrInput } from "@/lib/git-ship";

export function ShipDialog(props: {
  busy: boolean;
  pending: ShipCommitInput | null;
  pr: {
    defaultTitle: string;
    base: string;
    viaBrowser: boolean;
  } | null;
  onClose: () => void;
  onSubmit: (opts: { commit: ShipCommitInput | null; pr: ShipPrInput | null }) => void;
}) {
  const [message, setMessage] = useState(props.pending?.message ?? "");
  const [title, setTitle] = useState(
    props.pr?.defaultTitle.trim() || props.pending?.message.trim() || "",
  );
  const [body, setBody] = useState("");
  const [base, setBase] = useState(props.pr?.base ?? "main");
  const [draft, setDraft] = useState(false);

  const canSubmit =
    !props.busy &&
    (!props.pending || message.trim()) &&
    (!props.pr || (title.trim() && base.trim()));

  const submitLabel = (() => {
    if (props.pending && props.pr) {
      return props.pr.viaBrowser
        ? "Commit, push, open GitHub"
        : draft
          ? "Ship draft PR"
          : "Ship pull request";
    }
    if (props.pr) {
      return props.pr.viaBrowser
        ? "Push and open GitHub"
        : draft
          ? "Ship draft PR"
          : "Ship pull request";
    }
    return "Commit and push";
  })();

  return (
    <Dialog open onOpenChange={(o) => !o && props.onClose()}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Ship changes</DialogTitle>
          <DialogDescription>
            {props.pending && props.pr
              ? "Commit locally, push to GitHub, then open a pull request."
              : props.pending
                ? "Commit locally, then push to GitHub."
                : props.pr?.viaBrowser
                  ? "Rig pushes the branch, then opens GitHub with this filled in."
                  : "Rig pushes the branch and opens the pull request with the GitHub CLI."}
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          {props.pending && (
            <div className="space-y-1.5">
              <span className="text-xs font-medium text-muted-foreground">Commit message</span>
              <Textarea
                value={message}
                onChange={(e) => setMessage(e.target.value)}
                placeholder="What you changed"
                className="min-h-20 text-sm"
              />
            </div>
          )}
          {props.pr && (
            <>
              <Input
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="Pull request title"
              />
              <Textarea
                value={body}
                onChange={(e) => setBody(e.target.value)}
                placeholder="What changed and why (optional)"
                className="min-h-28 text-sm"
              />
              <div className="flex items-center gap-4 text-sm">
                <label htmlFor="ship-pr-base" className="flex items-center gap-2">
                  <span className="text-muted-foreground">Into</span>
                  <Input
                    id="ship-pr-base"
                    value={base}
                    onChange={(e) => setBase(e.target.value)}
                    className="h-8 w-40 font-mono text-xs"
                  />
                </label>
                <label htmlFor="ship-pr-draft" className="flex items-center gap-2">
                  <Checkbox
                    id="ship-pr-draft"
                    checked={draft}
                    onCheckedChange={(v) => setDraft(v === true)}
                  />
                  Draft
                </label>
              </div>
            </>
          )}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={props.onClose}>
            Cancel
          </Button>
          <Button
            disabled={!canSubmit}
            onClick={() =>
              props.onSubmit({
                commit: props.pending
                  ? { message: message.trim(), paths: props.pending.paths }
                  : null,
                pr: props.pr ? { title: title.trim(), body, base: base.trim(), draft } : null,
              })
            }
          >
            {props.busy && <Spinner />} {submitLabel}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
