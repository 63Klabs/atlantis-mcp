/**
 * Unit Tests for GitHub API DAO listRepositories across users and organizations
 *
 * Validates: the real `listRepositories` aggregates repositories from several users and
 * organizations in priority order, lets the first occurrence of a repository name win, keeps
 * going when one user or organization fails or is rate limited, keeps going when one
 * repository's custom property cannot be read, and excludes (with a warning) a repository whose
 * `atlantis_repository-type` value is empty. Replaces the skipped integration tests
 * `github-integration` 15.5.2 (error), 15.5.3 (rate limit, 429), 15.5.5 (warning, null value)
 * and the multi-user tests, and `multi-source-integration` 15.2.2 and 15.2.4
 * (0-0-8-prune-tests-and-ensure-automation, OD6).
 *
 * Mocked at the boundary only: `global.fetch`, `Config.settings()` (token source) and the logger.
 * The code under test is not mocked.
 *
 * Inputs: `connection.host` lists of one to three users or organizations.
 */
const GitHubAPI = require('../../../models/github-api');
const { Config } = require('../../../config');
const { tools: { DebugAndLog } } = require('@63klabs/cache-data');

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

/**
 * Build a minimal fetch Response stand-in.
 *
 * @param {number} status - HTTP status
 * @param {*} body - Value returned by `json()`
 * @param {Object<string, string>} [headers] - Response headers
 * @returns {Object} Response-like object
 */
function makeResponse(status, body, headers = {}) {
  return {
    ok: status >= 200 && status < 300,
    status,
    statusText: `status ${status}`,
    headers: new Map(Object.entries(headers)),
    json: async () => body
  };
}

/**
 * Build the GitHub repository list body for the given repository names.
 *
 * @param {Array<string>} names - Repository names
 * @returns {Array<Object>} Repository objects as the GitHub API returns them
 */
function repoList(names) {
  return names.map((name, index) => ({ id: index + 1, name, full_name: `owner/${name}` }));
}

/**
 * Install a fetch that answers by URL from a table of handlers.
 *
 * @param {Object<string, function(string): Object>} routes - Handler by URL prefix, longest match wins
 */
function routeFetch(routes) {
  global.fetch = jest.fn(async (url) => {
    const prefix = Object.keys(routes)
      .filter((candidate) => url.startsWith(candidate))
      .sort((a, b) => b.length - a.length)[0];
    if (!prefix) {
      throw new Error(`Unexpected fetch ${url}`);
    }
    return routes[prefix](url);
  });
}

const PROPERTY_OK = (value) => () => makeResponse(200, [{ property_name: 'atlantis_repository-type', value }]);

describe('GitHub API DAO listRepositories across users and organizations', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    Config.settings.mockReturnValue({ githubToken: 'ghp_unit_test_token_not_a_real_secret' });
  });

  afterEach(() => {
    delete global.fetch;
  });

  it('aggregates repositories from several users and organizations in priority order', async () => {
    routeFetch({
      'https://api.github.com/orgs/org-1/repos': () => makeResponse(200, repoList(['alpha'])),
      'https://api.github.com/orgs/org-2/repos': () => makeResponse(200, repoList(['beta'])),
      'https://api.github.com/orgs/org-3/repos': () => makeResponse(200, repoList(['gamma'])),
      'https://api.github.com/repos/': PROPERTY_OK('templates')
    });

    const result = await GitHubAPI.listRepositories({ host: ['org-1', 'org-2', 'org-3'], parameters: {} }, {});

    expect(result.repositories.map((repo) => `${repo.userOrg}/${repo.name}`)).toEqual([
      'org-1/alpha',
      'org-2/beta',
      'org-3/gamma'
    ]);
    expect(result.partialData).toBe(false);
    expect(result.errors).toBeUndefined();
  });

  it('keeps the repository from the higher priority organization when names repeat', async () => {
    routeFetch({
      'https://api.github.com/orgs/org-1/repos': () => makeResponse(200, repoList(['common-starter'])),
      'https://api.github.com/orgs/org-2/repos': () => makeResponse(200, repoList(['Common-Starter', 'other-starter'])),
      'https://api.github.com/repos/': PROPERTY_OK('app-starter')
    });

    const result = await GitHubAPI.listRepositories({ host: ['org-1', 'org-2'], parameters: {} }, {});

    // Names compare case-insensitively; the first occurrence (org-1) wins
    expect(result.repositories.map((repo) => `${repo.userOrg}/${repo.name}`)).toEqual([
      'org-1/common-starter',
      'org-2/other-starter'
    ]);
  });

  it('returns the other organizations and reports the one that failed', async () => {
    routeFetch({
      'https://api.github.com/orgs/org-1/repos': () => makeResponse(200, repoList(['alpha'])),
      'https://api.github.com/orgs/org-2/repos': () => makeResponse(500, {}),
      'https://api.github.com/orgs/org-3/repos': () => makeResponse(200, repoList(['gamma'])),
      'https://api.github.com/repos/': PROPERTY_OK('templates')
    });

    const result = await GitHubAPI.listRepositories({ host: ['org-1', 'org-2', 'org-3'], parameters: {} }, {});

    expect(result.repositories.map((repo) => repo.name)).toEqual(['alpha', 'gamma']);
    expect(result.partialData).toBe(true);
    expect(result.errors).toHaveLength(1);
    expect(result.errors[0]).toMatchObject({ source: 'org-2', sourceType: 'github' });
    expect(result.errors[0].error).toContain('500');
  });

  it('reports a 403 with no rate limit left as a rate limit error for that organization', async () => {
    routeFetch({
      'https://api.github.com/orgs/org-1/repos': () => makeResponse(403, {}, {
        'X-RateLimit-Remaining': '0',
        'X-RateLimit-Reset': String(Math.floor(Date.now() / 1000) + 3600)
      })
    });

    const result = await GitHubAPI.listRepositories({ host: ['org-1'], parameters: {} }, {});

    expect(result.repositories).toEqual([]);
    expect(result.partialData).toBe(true);
    expect(result.errors[0]).toMatchObject({ source: 'org-1', sourceType: 'github' });
    expect(result.errors[0].error).toContain('rate limit exceeded');
  });

  it('reports a 429 response as an error for that organization', async () => {
    routeFetch({
      'https://api.github.com/orgs/org-1/repos': () => makeResponse(429, {})
    });

    const result = await GitHubAPI.listRepositories({ host: ['org-1'], parameters: {} }, {});

    expect(result.repositories).toEqual([]);
    expect(result.partialData).toBe(true);
    expect(result.errors[0].error).toContain('429');
  });

  it('keeps the other repositories when one repository custom property request fails', async () => {
    routeFetch({
      'https://api.github.com/orgs/org-1/repos': () => makeResponse(200, repoList(['good-repo', 'broken-repo'])),
      'https://api.github.com/repos/org-1/broken-repo/': () => makeResponse(500, {}),
      'https://api.github.com/repos/org-1/good-repo/': PROPERTY_OK('templates')
    });

    const result = await GitHubAPI.listRepositories({ host: ['org-1'], parameters: {} }, {});

    expect(result.repositories.map((repo) => repo.name)).toEqual(['good-repo']);
    // A repository-level failure is logged and skipped; it does not make the organization partial
    expect(result.partialData).toBe(false);
    expect(DebugAndLog.warn).toHaveBeenCalledWith(expect.stringContaining('org-1/broken-repo'));
  });

  it('excludes a repository with no custom property value and logs a warning that names it', async () => {
    routeFetch({
      'https://api.github.com/orgs/org-1/repos': () => makeResponse(200, repoList(['typed-repo', 'untyped-repo'])),
      'https://api.github.com/repos/org-1/typed-repo/': PROPERTY_OK('templates'),
      'https://api.github.com/repos/org-1/untyped-repo/': PROPERTY_OK(null)
    });

    const result = await GitHubAPI.listRepositories({ host: ['org-1'], parameters: {} }, {});

    expect(result.repositories.map((repo) => repo.name)).toEqual(['typed-repo']);
    expect(DebugAndLog.warn).toHaveBeenCalledWith(expect.stringContaining('org-1/untyped-repo'));
  });

  it('excludes a repository whose custom properties request returns 404', async () => {
    routeFetch({
      'https://api.github.com/orgs/org-1/repos': () => makeResponse(200, repoList(['no-properties'])),
      'https://api.github.com/repos/': () => makeResponse(404, {})
    });

    const result = await GitHubAPI.listRepositories({ host: ['org-1'], parameters: {} }, {});

    expect(result.repositories).toEqual([]);
    expect(result.partialData).toBe(false);
  });
});
