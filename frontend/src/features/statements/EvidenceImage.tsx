import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/primitives';
import { Modal } from '@/components/ui/Modal';
import { Notice } from '@/components/ui/layout';
import { fetchBlobUrl, download } from '@/services/http';
import { useAction } from '@/hooks/useMutationToast';

/** Bank evidence uses authenticated requests; access tokens never enter image URLs. */
export function EvidenceImage({ path, title, version = '', viewLabel = 'View full screenshot' }: { path: string; title: string; version?: string; viewLabel?: string }) {
  const [image, setImage] = useState<string | null>(null);
  const [error, setError] = useState(false);
  const [open, setOpen] = useState(false);
  const save = useAction(() => download(path, undefined, 'bank-statement-screen.png'));
  useEffect(() => {
    let active = true;
    let url: string | undefined;
    setImage(null); setError(false); setOpen(false);
    fetchBlobUrl(path).then((result) => {
      url = result.url;
      if (active) setImage(url); else URL.revokeObjectURL(url);
    }).catch(() => { if (active) setError(true); });
    return () => { active = false; if (url) URL.revokeObjectURL(url); };
  }, [path, version]);
  return <div className="space-y-3">
    {error ? <Notice tone="warning">Saved image could not load. Refresh the page or run a new bank check.</Notice>
      : image ? <button type="button" className="group block w-full rounded-xl border border-line bg-surface-2 p-2 text-left transition-colors hover:border-brand-300 focus-visible:border-brand-400" onClick={() => setOpen(true)} aria-label={`Enlarge ${title}`}>
        <img src={image} onError={() => setError(true)} alt={title} className="max-h-64 w-full rounded-lg object-contain transition-transform group-hover:scale-[1.01]" />
      </button> : <div role="status" className="flex h-40 items-center justify-center rounded-xl border border-dashed border-line text-sm text-muted">Loading saved screenshot...</div>}
    <div className="flex flex-wrap gap-2">
      <Button size="sm" variant="outline" disabled={!image} onClick={() => setOpen(true)}>{viewLabel}</Button>
      <Button size="sm" variant="outline" loading={save.isPending} onClick={() => save.mutate(undefined)}>Download screenshot</Button>
    </div>
    <Modal open={open} onClose={() => setOpen(false)} title={title} size="xl">
      {image && <div className="max-h-[75vh] overflow-auto"><img src={image} alt={title} className="h-auto w-full" /></div>}
    </Modal>
  </div>;
}
