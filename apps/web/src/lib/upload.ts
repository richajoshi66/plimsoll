/** The browser's side of an upload: the file goes to this website, which passes it on. */
export type Uploaded = { readonly id: string } | { readonly message: string };

export async function upload(file: File): Promise<Uploaded> {
  const response = await fetch(`/imports/upload?file_name=${encodeURIComponent(file.name)}`, {
    method: "POST",
    headers: { "content-type": "text/csv" },
    body: file,
  });
  // A host may refuse a large request before it reaches this website's code, in words of its own.
  if (response.status === 413) return { message: "it is larger than this website accepts" };
  return (await response.json()) as Uploaded;
}
