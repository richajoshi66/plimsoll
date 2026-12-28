"use client";

import { Button, Field, Notice } from "@plimsoll/ui";
import { useRouter } from "next/navigation";
import { useState } from "react";

import { upload } from "../../../lib/upload.ts";

export function UploadForm() {
  const router = useRouter();
  const [problem, setProblem] = useState<string | null>(null);
  const [isSending, setIsSending] = useState(false);

  const send = async (file: File): Promise<void> => {
    setProblem(null);
    setIsSending(true);
    try {
      const sent = await upload(file);
      if ("id" in sent) {
        router.push(`/imports/${sent.id}`);
        return;
      }
      setProblem(`The file was not imported: ${sent.message}.`);
    } catch {
      setProblem("The file did not arrive. Check the connection and send it again.");
    }
    setIsSending(false);
  };

  return (
    <form
      className="stack"
      onSubmit={(event) => {
        event.preventDefault();
        const file = new FormData(event.currentTarget).get("file");
        if (file instanceof File) void send(file);
      }}
    >
      <div role="alert">{problem && <Notice kind="warn">{problem}</Notice>}</div>
      <Field label="CSV file" id="file" name="file" type="file" accept=".csv,text/csv" required />
      <div>
        <Button type="submit" disabled={isSending}>
          {isSending ? "Sending…" : "Import"}
        </Button>
      </div>
    </form>
  );
}
