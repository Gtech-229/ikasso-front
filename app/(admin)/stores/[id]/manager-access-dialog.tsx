"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { PasswordInput } from "@/components/ui/password-input";
import { Textarea } from "@/components/ui/textarea";
import { isApiError, UNEXPECTED_ERROR_MESSAGE } from "@/lib/api/errors";
import { apiFieldMessage } from "@/lib/api/field-errors";
import {
  resetManagerAccess,
  storeDetailQueryKey,
  type ManagerAccessReset,
  type StoreDetail,
} from "@/lib/api/stores";
import { REASON_MAX, reasonSchema } from "@/lib/store-lifecycle";

type Manager = StoreDetail["managers"][number];

const PASSWORD_MAX = 128;
// The API's messages (AdminResetManagerDto).
const PASSWORD_REQUIRED = "Le mot de passe actuel est requis";
const PASSWORD_TOO_LONG = "Le mot de passe actuel est trop long";
const WRONG_PASSWORD = "INVALID_CREDENTIALS";

const plural = (n: number, one: string, many: string) => `${n} ${n > 1 ? many : one}`;

/** The managers panel's heading (store-view.tsx): focus lands there when a manager's line is gone. */
export const MANAGERS_HEADING_ID = "managers-title";

function focusManagers() {
  document.getElementById(MANAGERS_HEADING_ID)?.focus();
}

/**
 * Resets a store manager's access after their identity was checked outside the
 * app (backend feature 32). The admin's password re-confirms the action; it
 * lives only in this dialog's state and is cleared after every answer.
 */
export function ManagerAccessDialog({
  storeId,
  manager,
  onClose,
}: {
  storeId: string;
  manager: Manager;
  onClose: () => void;
}) {
  const queryClient = useQueryClient();
  const name = `${manager.firstName} ${manager.lastName}`;
  const [reason, setReason] = useState("");
  const [clearQuestions, setClearQuestions] = useState(false);
  const [password, setPassword] = useState("");
  const [reasonError, setReasonError] = useState<string>();
  const [passwordError, setPasswordError] = useState<string>();
  const [result, setResult] = useState<ManagerAccessReset | null>(null);
  const passwordRef = useRef<HTMLInputElement>(null);
  // F-12: a wrong password is focused once the request has ended (the field is
  // still disabled while TanStack Query runs onError).
  const focusPassword = useRef(false);

  const mutation = useMutation({
    mutationFn: () =>
      resetManagerAccess(storeId, manager.userId, {
        currentPassword: password,
        reason: reason.trim(),
        clearSecurityQuestions: clearQuestions,
      }),
    onSuccess: (answer) => setResult(answer),
    onError: (error) => {
      if (isApiError(error) && error.error === WRONG_PASSWORD) {
        setPasswordError(error.message);
        focusPassword.current = true;
      }
    },
    // Never keep the password past an answer, whatever it was.
    onSettled: () => setPassword(""),
  });

  const pending = mutation.isPending;
  useEffect(() => {
    if (pending || !focusPassword.current) return;
    passwordRef.current?.focus();
    focusPassword.current = false;
  }, [pending]);

  const error = mutation.error;
  const wrongPassword = isApiError(error) && error.error === WRONG_PASSWORD;
  // No longer an active manager here: retrying cannot succeed.
  const gone = isApiError(error) && error.statusCode === 404;
  const reasonMessage = reasonError ?? apiFieldMessage(error, "reason");
  const passwordMessage = passwordError ?? apiFieldMessage(error, "currentPassword");
  const generalError =
    mutation.isError && !wrongPassword && !reasonMessage && !passwordMessage
      ? isApiError(error)
        ? error.message
        : UNEXPECTED_ERROR_MESSAGE
      : null;

  // The one way to close (button, Escape, outside press); never mid-request.
  function close() {
    if (mutation.isPending) return;
    onClose();
    // F-13: the reload drops this manager's line and its button; give focus a home.
    if (gone) {
      void queryClient
        .invalidateQueries({ queryKey: storeDetailQueryKey(storeId) })
        .then(() => requestAnimationFrame(focusManagers));
    }
  }

  function submit() {
    const parsedReason = reasonSchema.safeParse(reason);
    const nextReasonError = parsedReason.success ? undefined : parsedReason.error.issues[0]?.message;
    const nextPasswordError =
      password.length === 0 ? PASSWORD_REQUIRED : password.length > PASSWORD_MAX ? PASSWORD_TOO_LONG : undefined;
    setReasonError(nextReasonError);
    setPasswordError(nextPasswordError);
    if (nextReasonError) {
      document.getElementById("access-reason")?.focus();
      return;
    }
    if (nextPasswordError) {
      passwordRef.current?.focus();
      return;
    }
    mutation.reset();
    mutation.mutate();
  }

  if (result) {
    return (
      <AlertDialog open onOpenChange={(next) => !next && close()}>
        <AlertDialogContent className="sm:max-w-md">
          <AlertDialogHeader>
            <AlertDialogTitle>
              Accès de {result.firstName} {result.lastName} réinitialisé
            </AlertDialogTitle>
            <AlertDialogDescription role="status">
              {plural(result.sessionsRevoked, "session fermée", "sessions fermées")},{" "}
              {plural(result.devicesUntrusted, "appareil oublié", "appareils oubliés")}
              {result.securityQuestionsCleared ? ", questions de sécurité effacées" : ""}. Le gérant est prévenu
              par SMS ; il se reconnecte avec un code SMS et choisit un nouveau code PIN.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <Button variant="secondary" onClick={close}>
              Fermer
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    );
  }

  return (
    <AlertDialog open onOpenChange={(next) => !next && close()}>
      <AlertDialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-lg">
        <AlertDialogHeader>
          <AlertDialogTitle>Réinitialiser l’accès de {name} ?</AlertDialogTitle>
          <AlertDialogDescription>
            Vérifiez d’abord l’identité du gérant hors de l’application. Son code PIN sera effacé, toutes ses
            sessions fermées et ses appareils oubliés, dans toutes ses quincailleries. Il se reconnectera avec un
            code SMS et choisira un nouveau code PIN. Aucun argent n’est déplacé.
          </AlertDialogDescription>
        </AlertDialogHeader>

        <div className="flex flex-col gap-1.5">
          <label htmlFor="access-reason" className="text-[15px] font-semibold">
            Motif
          </label>
          <Textarea
            id="access-reason"
            value={reason}
            maxLength={REASON_MAX}
            rows={3}
            disabled={pending || gone}
            placeholder="Ex. : téléphone perdu, identité vérifiée par appel"
            onChange={(event) => {
              setReason(event.target.value);
              if (reasonError) setReasonError(undefined);
            }}
            aria-invalid={reasonMessage ? true : undefined}
            aria-describedby={reasonMessage ? "access-reason-count access-reason-error" : "access-reason-count"}
            className="text-[15px]"
          />
          <p id="access-reason-count" className="text-right text-[13px] text-muted-ink">
            {reason.trim().length} / {REASON_MAX}
          </p>
          {reasonMessage && (
            <p id="access-reason-error" role="alert" className="text-[14px] text-danger">
              {reasonMessage}
            </p>
          )}
        </div>

        <div className="flex items-start gap-3">
          <Checkbox
            id="access-clear-questions"
            checked={clearQuestions}
            disabled={pending || gone}
            className="mt-1"
            aria-describedby="access-clear-questions-hint"
            onCheckedChange={(checked) => setClearQuestions(checked)}
          />
          <label htmlFor="access-clear-questions" className="flex flex-col text-[15px]">
            Effacer aussi les questions de sécurité
            <span id="access-clear-questions-hint" className="text-[13px] text-muted-ink">
              S’il a oublié ses réponses. Sinon, il devra y répondre pour choisir son nouveau code PIN.
            </span>
          </label>
        </div>

        <div className="flex flex-col gap-1.5">
          <label htmlFor="access-password" className="text-[15px] font-semibold">
            Votre mot de passe
          </label>
          <PasswordInput
            ref={passwordRef}
            id="access-password"
            value={password}
            autoComplete="current-password"
            maxLength={PASSWORD_MAX}
            disabled={pending || gone}
            onChange={(event) => {
              setPassword(event.target.value);
              if (passwordError) setPasswordError(undefined);
            }}
            aria-invalid={passwordMessage ? true : undefined}
            aria-describedby={passwordMessage ? "access-password-hint access-password-error" : "access-password-hint"}
          />
          <p id="access-password-hint" className="text-[13px] text-muted-ink">
            Pour confirmer la réinitialisation.
          </p>
          {passwordMessage && (
            <p id="access-password-error" role="alert" className="text-[14px] text-danger">
              {passwordMessage}
            </p>
          )}
        </div>

        {generalError && (
          <p role="alert" className="rounded-control bg-danger/10 px-4 py-3 text-[15px] text-danger">
            {generalError}
          </p>
        )}

        <AlertDialogFooter>
          <Button variant="secondary" disabled={pending} onClick={close}>
            {gone ? "Fermer la fenêtre" : "Annuler"}
          </Button>
          <Button variant="destructive" disabled={pending || gone} onClick={submit}>
            {pending ? "Réinitialisation…" : "Réinitialiser l’accès"}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
