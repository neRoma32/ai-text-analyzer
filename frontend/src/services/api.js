import axios from 'axios';

const client = axios.create({ baseURL: 'http://127.0.0.1:8000/api/v1' });

async function post(path, text, options) {
  const { data } = await client.post(path, { text, ...options });
  return data;
}

export const api = {
  documentLimits: async () => (await client.get('document-limits', { timeout: 4000 })).data,
  modes: async () => (await client.get('modes', { timeout: 4000 })).data,
  usage: async signal => (await client.get('usage', { signal, timeout: 4000 })).data,
  checkGrammar: (text, options) => post('check', text, options),
  fastCheck: text => post('check/fast', text, { mode: 'local' }),
  translate: (text, target, options) => post('translate', text, { ...options, target_language: target }),
  summarize: (text, options) => post('summarize', text, options),
  expand: (text, options) => post('expand', text, options),
  rewrite: (text, options) => post('rewrite', text, options),
  describeText: (text, options) => post('describe', text, options),
  getKeywords: (text, options) => post('keywords', text, options),
  report: async (type, text, options) => {
    const { data } = await client.post('report/' + type, { text, ...options }, { responseType: 'blob' });
    return data;
  },
  analyzeFile: async (file, options) => {
    const form = new FormData();
    form.append('file', file);
    form.append('mode', options.mode);
    form.append('private', String(options.private));
    return (await client.post('analyze/file', form)).data;
  },
};
