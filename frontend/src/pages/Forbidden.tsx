import { ArrowLeft, LayoutDashboard, ShieldOff } from 'lucide-react';
import { Link, useNavigate } from 'react-router-dom';
import { Button } from '@/components/ui/primitives';
import { EmptyState } from '@/components/ui/States';

/** Shown when a signed-in user opens a page their role does not include. The API refuses the data independently. */
export default function Forbidden({ permission }: { permission?: string }) {
  const navigate = useNavigate();
  return (
    <div className="card max-w-xl mx-auto mt-6 sm:mt-12" role="alert">
      <EmptyState icon={<ShieldOff className="h-6 w-6" />} title="You do not have access to this page"
        body={<>Your role in this organisation does not include {permission ? <code className="rounded bg-surface-2 px-1 py-0.5 text-[12px]">{permission}</code> : 'the required permission'}. Ask an owner or administrator if you need it.</>}
        action={<div className="flex flex-wrap justify-center gap-2">
          <Button variant="outline" icon={<ArrowLeft className="h-4 w-4" />} onClick={() => navigate(-1)}>Go back</Button>
          <Link to="/"><Button icon={<LayoutDashboard className="h-4 w-4" />}>Return to the dashboard</Button></Link>
        </div>} />
    </div>
  );
}
