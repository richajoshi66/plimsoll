/** The browser's side of an upload: the file goes to this website, which passes it on. */
export type Uploaded = { readonly id: string } | { readonly message: string };

export async function upload(file: File): Promise<Uploaded> {
  const response = await fetch(`/imports/upload?file_name=${encodeURIComponent(file.name)}`, {
    method: "POST",
    headers: { "content-type": "text/csv" },
    body: file,
  });
  return (await response.json()) as Uploaded;
}
