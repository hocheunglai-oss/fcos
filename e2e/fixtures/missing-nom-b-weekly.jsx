import React from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { appClient } from '@/api/appClient';
import MissingNomBWeekly from '@/pages/MissingNomBWeekly';
import '@/index.css';

// The fixture supplies a local-only transport; no authentication or provider is used.
appClient.functions.invoke = async (name, body) => {
  const response = await fetch(`/fixture-api/${name}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  return { data: await response.json() };
};
const query = new URLSearchParams(location.search);
createRoot(document.getElementById('root')).render(<MemoryRouter initialEntries={[`/missing-nom-b/weekly?week=${query.get('week') || ''}`]}><MissingNomBWeekly /></MemoryRouter>);
