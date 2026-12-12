import { ArrowLeft, Compass, LayoutDashboard } from 'lucide-react';
import { Link, useNavigate } from 'react-router-dom';
import { Button } from '@/components/ui/primitives';
import { EmptyState } from '@/components/ui/States';

export default function NotFound() {
  const navigate = useNavigate();
  return (
    <div className="card max-w-xl mx-auto mt-6 sm:mt-12">
      <EmptyState icon={<Compass className="h-6 w-6" />} title="Page not found"
        body="The page you are looking for does not exist or has moved. Check the address, or head back to the dashboard."
        action={<div className="flex flex-wrap justify-center gap-2">
          <Button variant="outline" icon={<ArrowLeft className="h-4 w-4" />} onClick={() => navigate(-1)}>Go back</Button>
          <Link to="/"><Button icon={<LayoutDashboard className="h-4 w-4" />}>Return to the dashboard</Button></Link>
        </div>} />
    </div>
  );
}
