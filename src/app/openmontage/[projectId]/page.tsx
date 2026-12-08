import type { Metadata } from 'next';
import { Workbench } from './workbench';
import './workbench.css';

export const metadata: Metadata = { title: '审片与改稿 · OpenMontage 片场' };

export default function OpenMontagePage({ params }: { params: { projectId: string } }) {
  return <Workbench projectId={params.projectId} />;
}
