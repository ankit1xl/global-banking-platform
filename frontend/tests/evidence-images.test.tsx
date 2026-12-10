import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import { EvidenceImage } from '@/features/statements/EvidenceImage';
import { mockFetch, renderWithProviders, signIn } from './helpers';

it('previews protected screenshots with auth headers and releases the private blob URL', async () => {
  signIn();
  class ImageURL extends URL {
    static createObjectURL = vi.fn(() => 'blob:private-bank-screen');
    static revokeObjectURL = vi.fn();
  }
  vi.stubGlobal('URL', ImageURL);
  const fetch = mockFetch({ '/private-screen': () => new Response(new Uint8Array([137, 80, 78, 71]), { headers: { 'Content-Type': 'image/png' } }) });
  const view = renderWithProviders(<EvidenceImage path="/private-screen" title="Saved statement" />);
  const image = await screen.findByRole('img', { name: 'Saved statement' });
  expect(image).toHaveAttribute('src', 'blob:private-bank-screen');
  expect(fetch.mock.calls[0][1]?.headers).toMatchObject({ Authorization: 'Bearer token-abc' });
  expect(String(fetch.mock.calls[0][0])).not.toContain('token-abc');
  await userEvent.click(screen.getByRole('button', { name: 'View full screenshot' }));
  expect(screen.getByRole('dialog')).toBeInTheDocument();
  view.unmount();
  await waitFor(() => expect(ImageURL.revokeObjectURL).toHaveBeenCalledWith('blob:private-bank-screen'));
});

it('shows a clear failure instead of a broken image when evidence access is denied', async () => {
  signIn();
  mockFetch({ '/private-screen': () => new Response(JSON.stringify({ error: { code: 'forbidden', message: 'Access denied' } }), { status: 403 }) });
  renderWithProviders(<EvidenceImage path="/private-screen" title="Saved statement" />);
  expect(await screen.findByText(/Saved image could not load/)).toBeInTheDocument();
  expect(screen.queryByRole('img')).not.toBeInTheDocument();
});
