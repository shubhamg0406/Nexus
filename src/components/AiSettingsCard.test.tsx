// @vitest-environment happy-dom
import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import '@testing-library/jest-dom/vitest';

const api = vi.hoisted(() => ({ get: vi.fn(), save: vi.fn() }));
vi.mock('../lib/aiCredentialsApi', async (original) => ({ ...(await original<object>()), getAiCredentials: api.get, saveAiCredentials: api.save }));
import { AiSettingsCard } from './AiSettingsCard';

it('saves the key for reading screenshots and does not show it again', async () => {
  api.get.mockResolvedValue({ provider: null, model: null, apiKeyLast4: null });
  api.save.mockResolvedValue({ provider: 'gemini', model: 'gemini-x', apiKeyLast4: '1234' });
  render(<AiSettingsCard />);
  const field = await screen.findByPlaceholderText(/Google Gemini key/);
  fireEvent.change(field, { target: { value: 'invented-1234' } });
  fireEvent.click(screen.getByRole('button', { name: 'Save' }));
  await waitFor(() => expect(api.save).toHaveBeenCalledWith(expect.objectContaining({ provider: 'gemini', apiKey: 'invented-1234' })));
  await waitFor(() => expect(field).toHaveValue(''));
});
