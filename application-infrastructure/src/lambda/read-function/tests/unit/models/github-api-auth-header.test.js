/**
 * Unit Tests for the GitHub API DAO authentication header
 *
 * Validates: the real `models/github-api.js` sends `Authorization: Bearer <token>` on every
 * GitHub request it makes, takes the token from `Config.settings().githubToken` on each call,
 * and does not call GitHub when no token is configured. Replaces the skipped integration test
 * `github-integration` 15.5.1 "should authenticate with GitHub using token from SSM"
 * (0-0-8-prune-tests-and-ensure-automation, OD6).
 *
 * Mocked at the boundary only: `global.fetch` (the HTTP layer), `Config.settings()` (the
 * token source, SSM at runtime) and the logger. The code under test is not mocked.
 *
 * Inputs: `listRepositories`, `getRepository`, `getCustomProperty`, `getReadme`,
 * `getReleases`, and `getRepositoryStats`, each called with a known token.
 */
const GitHubAPI = require('../../../models/github-api');
const { Config } = require('../../../config');

jest.mock('../../../config', () => ({
  Config: {
    settings: jest.fn()
  }
}));

jest.mock('@63klabs/cache-data', () => ({
  tools: {
    DebugAndLog: {
      debug: jest.fn(),
      info: jest.fn(),
      warn: jest.fn(),
      error: jest.fn()
    }
  }
}));

const TOKEN = 'ghp_unit_test_token_not_a_real_secret';

/**
 * Build a minimal fetch Response stand-in.
 *
 * @param {number} status - HTTP status
 * @param {*} body - Value returned by `json()`
 * @returns {Object} Response-like object
 */
function makeResponse(status, body) {
  return {
    ok: status >= 200 && status < 300,
    status,
    statusText: status === 401 ? 'Unauthorized' : 'OK',
    headers: new Map(),
    json: async () => body
  };
}

const REPO_BODY = {
  id: 1,
  name: 'repo1',
  full_name: 'test-org/repo1',
  html_url: 'https://github.com/test-org/repo1'
};

/**
 * Route a GitHub URL to a canned response.
 *
 * @param {string} url - Request URL
 * @returns {Object} Response-like object
 */
function routeGitHub(url) {
  if (url.endsWith('/properties/values')) {
    return makeResponse(200, [{ property_name: 'atlantis_repository-type', value: 'templates' }]);
  }
  if (url.endsWith('/readme')) {
    return makeResponse(200, { name: 'README.md', path: 'README.md', content: Buffer.from('hi').toString('base64') });
  }
  if (url.endsWith('/releases')) {
    return makeResponse(200, []);
  }
  if (url.includes('/repos?per_page=')) {
    return makeResponse(200, [REPO_BODY]);
  }
  return makeResponse(200, REPO_BODY);
}

/**
 * Collect the Authorization header of every fetch call made so far.
 *
 * @returns {Array<string|undefined>} Header value per call, in call order
 */
function authorizationHeaders() {
  return global.fetch.mock.calls.map(([, options]) => options && options.headers && options.headers.Authorization);
}

describe('GitHub API DAO authentication header', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    Config.settings.mockReturnValue({ githubToken: TOKEN });
    global.fetch = jest.fn(async (url) => routeGitHub(url));
  });

  afterEach(() => {
    delete global.fetch;
  });

  it('listRepositories sends the Bearer token on the repository list and the custom property requests', async () => {
    const result = await GitHubAPI.listRepositories({ host: ['test-org'], parameters: {} }, {});

    // One list request and one custom property request, both authenticated
    expect(global.fetch).toHaveBeenCalledTimes(2);
    expect(global.fetch.mock.calls[0][0]).toBe('https://api.github.com/orgs/test-org/repos?per_page=100');
    expect(global.fetch.mock.calls[1][0]).toBe('https://api.github.com/repos/test-org/repo1/properties/values');
    expect(authorizationHeaders()).toEqual([`Bearer ${TOKEN}`, `Bearer ${TOKEN}`]);
    expect(result.repositories).toHaveLength(1);
    expect(result.partialData).toBe(false);
  });

  it('listRepositories sends the Bearer token on the user fallback request after an organization 404', async () => {
    global.fetch = jest.fn(async (url) => {
      if (url.startsWith('https://api.github.com/orgs/')) {
        return makeResponse(404, {});
      }
      return routeGitHub(url);
    });

    await GitHubAPI.listRepositories({ host: ['some-user'], parameters: {} }, {});

    const urls = global.fetch.mock.calls.map(([url]) => url);
    expect(urls[0]).toBe('https://api.github.com/orgs/some-user/repos?per_page=100');
    expect(urls[1]).toBe('https://api.github.com/users/some-user/repos?per_page=100');
    expect(authorizationHeaders().every((value) => value === `Bearer ${TOKEN}`)).toBe(true);
    expect(authorizationHeaders()).toHaveLength(urls.length);
  });

  it('sends the GitHub media type and API version headers with the token', async () => {
    await GitHubAPI.listRepositories({ host: ['test-org'], parameters: {} }, {});

    const headers = global.fetch.mock.calls[0][1].headers;
    expect(headers).toEqual({
      'Authorization': `Bearer ${TOKEN}`,
      'Accept': 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28'
    });
  });

  it('getRepository sends the Bearer token on the repository and custom property requests', async () => {
    const repo = await GitHubAPI.getRepository({ host: 'test-org', parameters: { repositoryName: 'repo1' } }, {});

    expect(repo).not.toBeNull();
    expect(global.fetch).toHaveBeenCalledTimes(2);
    expect(authorizationHeaders()).toEqual([`Bearer ${TOKEN}`, `Bearer ${TOKEN}`]);
  });

  it.each([
    ['getCustomProperty', () => GitHubAPI.getCustomProperty('test-org', 'repo1', TOKEN), '/properties/values'],
    ['getReadme', () => GitHubAPI.getReadme('test-org', 'repo1', TOKEN), '/readme'],
    ['getReleases', () => GitHubAPI.getReleases('test-org', 'repo1', TOKEN), '/releases'],
    ['getRepositoryStats', () => GitHubAPI.getRepositoryStats('test-org', 'repo1', TOKEN), '/repos/test-org/repo1']
  ])('%s sends the token it is given as a Bearer header', async (_name, call, urlEnd) => {
    await call();

    expect(global.fetch).toHaveBeenCalledTimes(1);
    expect(global.fetch.mock.calls[0][0].endsWith(urlEnd)).toBe(true);
    expect(authorizationHeaders()).toEqual([`Bearer ${TOKEN}`]);
  });

  it('reads the token from Config.settings() on each call instead of keeping a copy', async () => {
    await GitHubAPI.listRepositories({ host: ['test-org'], parameters: {} }, {});
    Config.settings.mockReturnValue({ githubToken: 'ghp_rotated_token_not_a_real_secret' });
    global.fetch.mockClear();

    await GitHubAPI.listRepositories({ host: ['test-org'], parameters: {} }, {});

    expect(authorizationHeaders()).toEqual([
      'Bearer ghp_rotated_token_not_a_real_secret',
      'Bearer ghp_rotated_token_not_a_real_secret'
    ]);
  });

  it('listRepositories throws and calls no GitHub endpoint when no token is configured', async () => {
    Config.settings.mockReturnValue({});

    await expect(GitHubAPI.listRepositories({ host: ['test-org'], parameters: {} }, {}))
      .rejects.toThrow('GitHub token not configured');
    expect(global.fetch).not.toHaveBeenCalled();
  });

  it('getRepository throws and calls no GitHub endpoint when no token is configured', async () => {
    Config.settings.mockReturnValue({});

    await expect(GitHubAPI.getRepository({ host: 'test-org', parameters: { repositoryName: 'repo1' } }, {}))
      .rejects.toThrow('GitHub token not configured');
    expect(global.fetch).not.toHaveBeenCalled();
  });

  it('listRepositories reports a 401 response as a partial result for that user or organization', async () => {
    global.fetch = jest.fn(async () => makeResponse(401, { message: 'Bad credentials' }));

    const result = await GitHubAPI.listRepositories({ host: ['test-org'], parameters: {} }, {});

    expect(result.repositories).toEqual([]);
    expect(result.partialData).toBe(true);
    expect(result.errors).toHaveLength(1);
    expect(result.errors[0]).toMatchObject({ source: 'test-org', sourceType: 'github' });
    expect(result.errors[0].error).toContain('401');
  });
});
