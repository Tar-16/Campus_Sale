import { expect, it } from 'vitest';
import { WithDemoPhotos } from './demoPhotos.js';
import { MemoryStorage } from './memory.js';

const setup = () => {
  const uploads = new MemoryStorage();
  return { uploads, storage: new WithDemoPhotos(uploads, 'https://sale.example.com') };
};

it('serves demo photos from the web app and uploads from the provider', async () => {
  const { storage } = setup();
  const { key } = await storage.put({
    prefix: 'listings/1',
    extension: 'png',
    contentType: 'image/png',
    body: Buffer.from('x'),
  });
  expect(storage.publicUrl('demo/monitor.jpg')).toBe('https://sale.example.com/demo/monitor.jpg');
  expect(storage.publicUrl(key)).toBe(`/uploads/${key}`);
});

it('deletes uploads, and leaves the shared photos alone', async () => {
  const { uploads, storage } = setup();
  uploads.objects.set('demo/monitor.jpg', { body: Buffer.from(''), contentType: 'image/jpeg' });
  uploads.objects.set('listings/1/a.png', { body: Buffer.from(''), contentType: 'image/png' });
  await storage.delete('demo/monitor.jpg');
  await storage.delete('listings/1/a.png');
  expect([...uploads.objects.keys()]).toEqual(['demo/monitor.jpg']);
});
