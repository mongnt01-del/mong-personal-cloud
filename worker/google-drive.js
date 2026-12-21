const DRIVE_API = 'https://www.googleapis.com';

const corsHeaders = (origin) => ({
  'Access-Control-Allow-Origin': origin || '*',
  'Access-Control-Allow-Methods': 'GET,POST,DELETE,PATCH,OPTIONS',
  'Access-Control-Allow-Headers': 'Authorization,Content-Type,X-File-Name',
  'Access-Control-Max-Age': '86400'
});

function json(body, status = 200, headers = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', ...headers }
  });
}

function safeQuery(value) {
  return String(value).replace(/\\/g, '\\\\').replace(/'/g, "\\'");
}

async function requireSupabaseUser(request, env) {
  const authorization = request.headers.get('Authorization');
  if (!authorization?.startsWith('Bearer ')) throw new Error('Chua dang nhap.');

  const response = await fetch(`${env.SUPABASE_URL}/auth/v1/user`, {
    headers: {
      Authorization: authorization,
      apikey: env.SUPABASE_ANON_KEY
    }
  });

  if (!response.ok) throw new Error('Phien dang nhap khong hop le.');
  return response.json();
}

async function getRefreshToken(env) {
  const stored = await env.GOOGLE_DRIVE_TOKENS?.get('refresh_token');
  if (stored) return stored;
  if (env.GOOGLE_REFRESH_TOKEN) return env.GOOGLE_REFRESH_TOKEN;
  throw new Error('Google Drive chua xac thuc. Hay mo /oauth/login.');
}

async function getAccessToken(env) {
  const refreshToken = await getRefreshToken(env);
  const response = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: env.GOOGLE_CLIENT_ID,
      client_secret: env.GOOGLE_CLIENT_SECRET,
      refresh_token: refreshToken,
      grant_type: 'refresh_token'
    })
  });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error_description || data.error || 'Khong the lay Google access token.');
  return data.access_token;
}

async function googleRequest(env, path, options = {}) {
  const accessToken = await getAccessToken(env);
  const response = await fetch(`${DRIVE_API}${path}`, {
    ...options,
    headers: {
      Authorization: `Bearer ${accessToken}`,
      ...(options.headers || {})
    }
  });
  return response;
}

async function googleJson(env, path, options = {}) {
  const response = await googleRequest(env, path, options);
  const text = await response.text();
  let data = {};
  try { data = text ? JSON.parse(text) : {}; } catch {}
  if (!response.ok) throw new Error(data.error?.message || data.error || `Google Drive loi (${response.status}).`);
  return data;
}

async function ensureRoot(env) {
  const cached = await env.GOOGLE_DRIVE_TOKENS?.get('root_folder_id');
  if (cached) return cached;

  const query = `mimeType='application/vnd.google-apps.folder' and name='Mong Personal Cloud' and 'root' in parents and trashed=false`;
  const found = await googleJson(env, `/drive/v3/files?q=${encodeURIComponent(query)}&fields=files(id,name)&pageSize=10`);
  let id;
  if (found.files?.length) {
    id = found.files[0].id;
  } else {
    const created = await googleJson(env, '/drive/v3/files', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Mong Personal Cloud',
        mimeType: 'application/vnd.google-apps.folder',
        parents: ['root']
      })
    });
    id = created.id;
  }

  await env.GOOGLE_DRIVE_TOKENS?.put('root_folder_id', id);
  return id;
}

async function getFolder(env, parentId, name) {
  const query = `mimeType='application/vnd.google-apps.folder' and name='${safeQuery(name)}' and '${safeQuery(parentId)}' in parents and trashed=false`;
  const data = await googleJson(env, `/drive/v3/files?q=${encodeURIComponent(query)}&fields=files(id,name)&pageSize=10`);
  return data.files?.[0] || null;
}

async function ensureFolderPath(env, prefix) {
  let parentId = await ensureRoot(env);
  const parts = String(prefix || '').replace(/^\/+|\/+$/g, '').split('/').filter(Boolean);
  for (const part of parts) {
    let folder = await getFolder(env, parentId, part);
    if (!folder) {
      folder = await googleJson(env, '/drive/v3/files', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: part,
          mimeType: 'application/vnd.google-apps.folder',
          parents: [parentId]
        })
      });
    }
    parentId = folder.id;
  }
  return parentId;
}

async function resolveFolder(env, prefix) {
  if (!prefix) return ensureRoot(env);
  return ensureFolderPath(env, prefix);
}

async function findItem(env, key) {
  const clean = String(key || '').replace(/^\/+|\/+$/g, '');
  if (!clean) return null;
  const parts = clean.split('/');
  const name = parts.pop();
  const parentId = await resolveFolder(env, parts.join('/'));
  const query = `name='${safeQuery(name)}' and '${safeQuery(parentId)}' in parents and trashed=false`;
  const data = await googleJson(env, `/drive/v3/files?q=${encodeURIComponent(query)}&fields=files(id,name,mimeType,size,modifiedTime,createdTime,thumbnailLink)&pageSize=20`);
  return data.files?.find(file => file.name === name) || null;
}

async function listPrefix(env, prefix) {
  const folderId = await resolveFolder(env, prefix);
  let pageToken = null;
  const folders = [];
  const files = [];

  do {
    const params = new URLSearchParams({
      q: `'${folderId}' in parents and trashed=false`,
      fields: 'nextPageToken,files(id,name,mimeType,size,modifiedTime,createdTime,thumbnailLink)',
      pageSize: '1000',
      orderBy: 'folder,name'
    });
    if (pageToken) params.set('pageToken', pageToken);
    const data = await googleJson(env, `/drive/v3/files?${params}`);
    for (const item of data.files || []) {
      const isFolder = item.mimeType === 'application/vnd.google-apps.folder';
      if (isFolder) folders.push(`${prefix}${item.name}/`);
      else files.push({
        key: `${prefix}${item.name}`,
        name: item.name,
        size: Number(item.size || 0),
        type: item.mimeType || 'application/octet-stream',
        uploaded: item.createdTime || item.modifiedTime || '',
        updated: item.modifiedTime || item.createdTime || ''
      });
    }
    pageToken = data.nextPageToken || null;
  } while (pageToken);

  folders.sort((a, b) => a.localeCompare(b));
  files.sort((a, b) => a.name.localeCompare(b.name));
  return { folders, files };
}

async function createFolder(env, prefix) {
  const clean = String(prefix || '').replace(/^\/+|\/+$/g, '');
  if (!clean) throw new Error('Ten thu muc khong hop le.');
  const parts = clean.split('/');
  const name = parts.pop();
  const parentId = await resolveFolder(env, parts.join('/'));
  const existing = await getFolder(env, parentId, name);
  if (existing) return existing;
  return googleJson(env, '/drive/v3/files', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      name,
      mimeType: 'application/vnd.google-apps.folder',
      parents: [parentId]
    })
  });
}

async function uploadFile(env, key, request) {
  const clean = String(key || '').replace(/^\/+/, '');
  if (!clean) throw new Error('Ten file khong hop le.');
  const parts = clean.split('/');
  const name = decodeURIComponent(parts.pop());
  const parentId = await resolveFolder(env, parts.join('/'));
  const existing = await findItem(env, clean);
  const bytes = await request.arrayBuffer();
  const contentType = request.headers.get('Content-Type') || 'application/octet-stream';
  const metadata = { name, parents: [parentId], mimeType: contentType };
  const boundary = 'mong_personal_cloud_boundary';

  const metadataBytes = new TextEncoder().encode(
    `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(metadata)}\r\n--${boundary}\r\nContent-Type: ${contentType}\r\n\r\n`
  );
  const closingBytes = new TextEncoder().encode(`\r\n--${boundary}--`);
  const body = new Uint8Array(metadataBytes.length + bytes.byteLength + closingBytes.length);
  body.set(metadataBytes, 0);
  body.set(new Uint8Array(bytes), metadataBytes.length);
  body.set(closingBytes, metadataBytes.length + bytes.byteLength);

  const path = existing?.id
    ? `/upload/drive/v3/files/${encodeURIComponent(existing.id)}?uploadType=multipart&fields=id,name,size,mimeType`
    : `/upload/drive/v3/files?uploadType=multipart&fields=id,name,size,mimeType`;
  const accessToken = await getAccessToken(env);
  const response = await fetch(`${DRIVE_API}${path}`, {
    method: existing?.id ? 'PATCH' : 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': `multipart/related; boundary=${boundary}`
    },
    body
  });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error?.message || 'Khong the upload file.');
  return data;
}

async function deleteItem(env, key, folder) {
  const clean = String(key || '').replace(/\/+$/, '');
  const item = await findItem(env, clean);
  if (!item) throw new Error('Khong tim thay file hoac thu muc.');
  if (folder && item.mimeType !== 'application/vnd.google-apps.folder') throw new Error('Khong phai thu muc.');
  await googleJson(env, `/drive/v3/files/${encodeURIComponent(item.id)}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ trashed: true })
  });
  return item;
}

async function renameItem(env, body) {
  const item = await findItem(env, body.from);
  if (!item) throw new Error('Khong tim thay muc can doi ten.');

  const to = String(body.to || '').replace(/^\/+/, '');
  const parts = to.replace(/\/+$/, '').split('/');
  const newName = parts.pop();
  const destinationId = await resolveFolder(env, parts.join('/'));
  const fromParts = String(body.from).replace(/\/+$/, '').split('/');
  const currentName = fromParts.pop();
  const currentParentId = await resolveFolder(env, fromParts.join('/'));
  const removeParents = body.folder ? '' : String(currentParentId);
  const patches = { name: newName };
  const params = new URLSearchParams();
  if (removeParents) params.set('removeParents', removeParents);
  params.set('addParents', destinationId);

  return googleJson(env, `/drive/v3/files/${encodeURIComponent(item.id)}?${params}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(patches)
  });
}

async function downloadItem(env, key) {
  const item = await findItem(env, key);
  if (!item) throw new Error('Khong tim thay file.');
  const accessToken = await getAccessToken(env);
  const response = await fetch(`${DRIVE_API}/drive/v3/files/${encodeURIComponent(item.id)}?alt=media`, {
    headers: { Authorization: `Bearer ${accessToken}` }
  });
  if (!response.ok) throw new Error(`Khong the tai file (${response.status}).`);
  return { response, item };
}

async function thumbnailItem(env, key) {
  const item = await findItem(env, key);
  if (!item?.thumbnailLink) throw new Error('Google Drive khong co thumbnail cho file nay.');
  const accessToken = await getAccessToken(env);
  const response = await fetch(item.thumbnailLink, {
    headers: { Authorization: `Bearer ${accessToken}` }
  });
  if (!response.ok) throw new Error(`Khong the tai thumbnail (${response.status}).`);
  return { response, item };
}

async function backblazeRequest(env, authorization, path, options = {}) {
  const candidates = path === '/api/drive/list?prefix='
    ? ['/api/drive/list?prefix=', '/api/drive/list']
    : [path];
  const attempts = [];
  let response;
  let text = '';

  for (const candidate of candidates) {
    response = await fetch(`${env.BACKBLAZE_API_URL}${candidate}`, {
      ...options,
      headers: {
        Authorization: authorization,
        ...(options.headers || {})
      }
    });
    text = await response.text();
    attempts.push({ url: candidate, status: response.status, body: text.slice(0, 500) });
    if (response.ok) break;
  }

  let data = {};
  try { data = text ? JSON.parse(text) : {}; } catch {}
  if (!response.ok) {
    const error = new Error(data.error || data.message || `Backblaze loi (${response.status}).`);
    error.attempts = attempts;
    throw error;
  }
  return data;
}

async function scanBackblaze(env, authorization) {
  const pending = [''];
  const visited = new Set();
  const files = [];
  const folders = new Set();
  while (pending.length) {
    const prefix = pending.shift();
    if (visited.has(prefix)) continue;
    visited.add(prefix);
    const data = await backblazeRequest(env, authorization, `/api/drive/list?prefix=${encodeURIComponent(prefix)}`);
    for (const file of data.files || []) {
      const key = String(file.key || file.name || '');
      if (key) {
        const fullKey = prefix && !key.startsWith(prefix) ? prefix + key : key;
        files.push({
          key: fullKey,
          name: String(file.name || fullKey.split('/').pop()),
          type: String(file.type || 'application/octet-stream')
        });
        const parts = fullKey.replace(/^\/+/, '').split('/');
        parts.pop();
        let inferredPrefix = '';
        for (const part of parts) {
          inferredPrefix += part + '/';
          folders.add(inferredPrefix);
        }
      }
    }
    for (const folder of data.folders || []) {
      const rawChild = String(folder || '').replace(/^\/+/, '').replace(/\/+$/, '');
      const normalizedPrefix = prefix.replace(/^\/+/, '').replace(/\/+$/, '');
      let child = rawChild;
      if (normalizedPrefix && !rawChild.startsWith(normalizedPrefix + '/') && rawChild !== normalizedPrefix) {
        child = normalizedPrefix + '/' + rawChild;
      }
      if (child) child = child + '/';
      if (child) folders.add(child);
      if (child && child !== prefix && !visited.has(child)) pending.push(child);
    }
  }
  return { files, folders: [...folders].sort((a,b)=>a.localeCompare(b)) };
}

async function migrateBackblazeFile(env, authorization, file) {
  const response = await fetch(
    `${env.BACKBLAZE_API_URL}/api/drive/download?key=${encodeURIComponent(file.key)}`,
    { headers: { Authorization: authorization } }
  );
  if (!response.ok) throw new Error(`Khong the tai Backblaze (${response.status}).`);

  const bytes = await response.arrayBuffer();
  const contentType = response.headers.get('Content-Type') || file.type || 'application/octet-stream';
  const parts = file.key.replace(/^\/+/, '').split('/');
  const name = parts.pop();
  const parentId = await resolveFolder(env, parts.join('/'));
  const existing = await findItem(env, file.key);
  const boundary = 'mong_personal_cloud_migration_boundary';
  const metadata = { name, parents: [parentId], mimeType: contentType };
  const metadataBytes = new TextEncoder().encode(
    `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(metadata)}\r\n--${boundary}\r\nContent-Type: ${contentType}\r\n\r\n`
  );
  const closingBytes = new TextEncoder().encode(`\r\n--${boundary}--`);
  const body = new Uint8Array(metadataBytes.length + bytes.byteLength + closingBytes.length);
  body.set(metadataBytes, 0);
  body.set(new Uint8Array(bytes), metadataBytes.length);
  body.set(closingBytes, metadataBytes.length + bytes.byteLength);

  const path = existing?.id
    ? `/upload/drive/v3/files/${encodeURIComponent(existing.id)}?uploadType=multipart&fields=id,name,size`
    : `/upload/drive/v3/files?uploadType=multipart&fields=id,name,size`;
  const accessToken = await getAccessToken(env);
  const uploadResponse = await fetch(`${DRIVE_API}${path}`, {
    method: existing?.id ? 'PATCH' : 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': `multipart/related; boundary=${boundary}`
    },
    body
  });
  if (!uploadResponse.ok) {
    const uploadText = await uploadResponse.text();
    throw new Error(uploadText || `Upload Google Drive loi (${uploadResponse.status}).`);
  }
  return uploadResponse.json();
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const origin = request.headers.get('Origin') || '';
    const allowedOrigin = origin === 'https://mongnt01-del.github.io' || origin === 'http://localhost:8080' ? origin : '*';
    const headers = corsHeaders(allowedOrigin);

    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers });

    try {
      if (url.pathname === '/oauth/login') {
        if (!env.GOOGLE_CLIENT_ID || !env.GOOGLE_CLIENT_SECRET) throw new Error('Chua cau hinh Google OAuth secrets.');
        const state = crypto.randomUUID();
        await env.GOOGLE_DRIVE_TOKENS?.put(`oauth_state:${state}`, '1', { expirationTtl: 600 });
        const redirectUri = `${url.origin}/oauth2callback`;
        const params = new URLSearchParams({
          client_id: env.GOOGLE_CLIENT_ID,
          redirect_uri: redirectUri,
          response_type: 'code',
          scope: 'https://www.googleapis.com/auth/drive.file',
          access_type: 'offline',
          prompt: 'consent',
          state
        });
        return Response.redirect(`https://accounts.google.com/o/oauth2/v2/auth?${params}`, 302);
      }

      if (url.pathname === '/oauth2callback') {
        const code = url.searchParams.get('code');
        const state = url.searchParams.get('state');
        if (!code) throw new Error(url.searchParams.get('error') || 'Google khong tra ve authorization code.');
        if (state) {
          const valid = await env.GOOGLE_DRIVE_TOKENS?.get(`oauth_state:${state}`);
          await env.GOOGLE_DRIVE_TOKENS?.delete(`oauth_state:${state}`);
          if (!valid) throw new Error('OAuth state khong hop le.');
        }
        const redirectUri = `${url.origin}/oauth2callback`;
        const response = await fetch('https://oauth2.googleapis.com/token', {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: new URLSearchParams({
            code,
            client_id: env.GOOGLE_CLIENT_ID,
            client_secret: env.GOOGLE_CLIENT_SECRET,
            redirect_uri: redirectUri,
            grant_type: 'authorization_code'
          })
        });
        const data = await response.json();
        if (!response.ok) throw new Error(data.error_description || data.error || 'Khong the trao doi OAuth code.');
        if (!data.refresh_token) throw new Error('Google khong tra refresh token. Thu revoke quyen cu va dang nhap lai.');
        await env.GOOGLE_DRIVE_TOKENS.put('refresh_token', data.refresh_token);
        await env.GOOGLE_DRIVE_TOKENS.delete('root_folder_id');
        return Response.redirect(env.FRONTEND_URL, 302);
      }

      if (url.pathname === '/oauth/status') {
        const refreshToken = await env.GOOGLE_DRIVE_TOKENS?.get('refresh_token');
        return json({ connected: !!refreshToken || !!env.GOOGLE_REFRESH_TOKEN }, 200, headers);
      }

      const authorization = request.headers.get('Authorization');
      await requireSupabaseUser(request, env);

      if (url.pathname === '/api/migrate/backblaze' && request.method === 'POST') {
        const key = url.searchParams.get('key');
        const folder = url.searchParams.get('folder');
        if (folder) {
          try {
            await resolveFolder(env, String(folder).replace(/^\/+|\/+$/g, ''));
            return json({ total: 1, migrated: 1, errors: [] }, 200, headers);
          } catch (error) {
            return json({ total: 1, migrated: 0, errors: [{ key: folder, error: error.message }] }, 200, headers);
          }
        }
        if (key) {
          try {
            await migrateBackblazeFile(env, authorization, { key });
            return json({ total: 1, migrated: 1, errors: [] }, 200, headers);
          } catch (error) {
            return json({ total: 1, migrated: 0, errors: [{ key, error: error.message }] }, 200, headers);
          }
        }
        if (url.searchParams.get('list') === '1' || (!key && !url.search)) {
          try {
            const scan = await scanBackblaze(env, authorization);
            return json({ total: scan.files.length, files: scan.files, folders: scan.folders, migrated: 0, errors: [] }, 200, headers);
          } catch (error) {
            return json({ total: 0, files: [], migrated: 0, errors: [{ key: 'Backblaze scan', error: error.message, attempts: error.attempts || [] }] }, 200, headers);
          }
        }
        return json({ error: 'Migration mode khong hop le.' }, 400, headers);
      }

      if (url.pathname === '/api/drive/list' && request.method === 'GET') {
        const prefix = url.searchParams.get('prefix') || '';
        return json(await listPrefix(env, prefix), 200, headers);
      }

      if (url.pathname === '/api/drive/folder' && request.method === 'POST') {
        const body = await request.json();
        return json(await createFolder(env, body.prefix), 200, headers);
      }

      if (url.pathname === '/api/drive/folder' && request.method === 'DELETE') {
        const key = url.searchParams.get('key') || '';
        return json(await deleteItem(env, key, true), 200, headers);
      }

      if (url.pathname === '/api/drive/delete' && request.method === 'DELETE') {
        const key = url.searchParams.get('key') || '';
        return json(await deleteItem(env, key, false), 200, headers);
      }

      if (url.pathname === '/api/drive/rename' && request.method === 'POST') {
        const body = await request.json();
        return json(await renameItem(env, body), 200, headers);
      }

      if (url.pathname === '/api/drive/upload' && request.method === 'POST') {
        const key = url.searchParams.get('key') || '';
        return json(await uploadFile(env, key, request), 200, headers);
      }

      if (url.pathname === '/api/drive/download' && request.method === 'GET') {
        const key = url.searchParams.get('key') || '';
        const { response, item } = await downloadItem(env, key);
        const downloadHeaders = {
          'Content-Type': response.headers.get('Content-Type') || item.mimeType || 'application/octet-stream',
          'Content-Length': response.headers.get('Content-Length') || '',
          'Cache-Control': 'private, max-age=60',
          ...headers
        };
        return new Response(response.body, { status: 200, headers: downloadHeaders });
      }

      if (url.pathname === '/api/drive/thumbnail' && request.method === 'GET') {
        const key = url.searchParams.get('key') || '';
        try {
          const { response, item } = await thumbnailItem(env, key);
          const thumbnailHeaders = {
            'Content-Type': response.headers.get('Content-Type') || 'image/jpeg',
            'Cache-Control': 'private, max-age=86400',
            ...headers
          };
          return new Response(response.body, { status: 200, headers: thumbnailHeaders });
        } catch (error) {
          return json({ error: error.message }, 404, headers);
        }
      }

      return json({ error: 'Not found' }, 404, headers);
    } catch (error) {
      return json({ error: error.message || 'Internal server error' }, 500, headers);
    }
  }
};
