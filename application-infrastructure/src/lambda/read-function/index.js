/**
 * Lambda handler for 63Klabs Atlantis MCP Server Read-Only Operations
 *
 * This Lambda function handles all read-only MCP protocol operations including:
 * - Template discovery and retrieval
 * - Starter code discovery
 * - Documentation search
 * - Naming convention validation
 * - Template update checking
 *
 * The handler performs cold start initialization via Config.init() and delegates
 * request routing to the Routes module.
 *
 * Uncaught errors are handled within try/catch/finally to provide logs and
 * error messages back to the client.
 *
 * @module lambda/read
 */

// >! Web service and cache framework package
const { tools: {DebugAndLog, ClientRequest, Response, Timer} } = require('@63klabs/cache-data');

// >! Application Modules
const { Config } = require('./config');
const Routes = require('./routes');
const RateLimiter = require('./utils/rate-limiter');
const AuthResolver = require('./utils/auth-resolver');
const IngressGuard = require('./utils/ingress-guard');

// >! Log a cold start and time it using Timer - stop Timer in finally block
const coldStartInitTimer = new Timer('coldStartTimer', true);

// >! Initialize Config - done outside of handler so it is only done on cold start
Config.init(); // >! we will await completion in the handler

/**
 * Lambda handler for MCP server read-only requests.
 *
 * This function is invoked by API Gateway for all incoming MCP requests.
 * It performs the following operations in order:
 *
 * 1. Cold Start Initialization:
 *    - Waits for Config.promise() to ensure Config.init() completed
 *    - Calls Config.prime() to pre-populate caches
 *    - Logs cold start timing (only on first invocation)
 *
 * 2. Request Parsing:
 *    - Creates a ClientRequest from the event and context
 *    - Creates a Response linked to the ClientRequest
 *
 * 2a. Origin Protection (only when CACHE_DATA_INGRESS_SECRET_NAME is set):
 *    - Refuses a request cache-data did not verify as coming from the distribution
 *    - Returns 401 (Cache-Control: no-store) before auth, rate limiting, or routing
 *
 * 3. Rate Limiting:
 *    - Checks rate limits using Config.settings().rateLimits
 *    - Returns 429 Too Many Requests if limit exceeded
 *    - Adds rate limit headers to the Response
 *    - For a valid, active API key, adds X-MCP-Key-Expires (ISO 8601 UTC) to
 *      both the 429 and the routed responses
 *
 * 4. Request Processing:
 *    - Delegates to Routes.process() for tool routing
 *    - Routes populates the shared Response instance
 *    - Calls response.finalize() once to produce the API Gateway response
 *
 * 5. Error Handling:
 *    - Catches and logs all errors with context
 *    - Reuses existing Response if available, otherwise creates standalone
 *    - Returns sanitized error responses to clients
 *
 * @async
 * @param {Object} event - API Gateway event object
 * @param {Object} event.body - Request body (JSON string)
 * @param {Object} event.headers - Request headers
 * @param {Object} event.queryStringParameters - Query parameters
 * @param {Object} event.requestContext - Request context with requestId, IP, etc.
 * @param {Object} event.requestContext.identity - Identity information
 * @param {string} event.requestContext.identity.sourceIp - Client IP address
 * @param {Object} context - Lambda context object
 * @param {string} context.requestId - Lambda request ID
 * @param {string} context.functionName - Lambda function name
 * @param {number} context.getRemainingTimeInMillis - Function to get remaining execution time
 * @returns {Promise<Object>} API Gateway response object
 * @returns {number} returns.statusCode - HTTP status code (200, 429, 500, etc.)
 * @returns {Object} returns.headers - Response headers including rate limit headers
 * @returns {string} returns.body - Response body (JSON string)
 *
 * @example
 * // Lambda handler invocation (cold start)
 * const event = {
 *   body: JSON.stringify({ tool: 'list_templates' }),
 *   headers: { 'Content-Type': 'application/json' },
 *   requestContext: {
 *     requestId: 'abc-123',
 *     identity: { sourceIp: '192.168.1.1' }
 *   }
 * };
 *
 * const response = await handler(event, context);
 * // First invocation: Config.init() runs, cold start logged
 * // Returns: {
 * //   statusCode: 200,
 * //   headers: {
 * //     'X-RateLimit-Limit': '100',
 * //     'X-RateLimit-Remaining': '99',
 * //     'X-RateLimit-Reset': '1234567890',
 * //     'X-MCP-Version': '1.0',
 * //     'X-MCP-Key-Expires': '2027-04-21T14:03:00.000Z', // only for a valid, active API key
 * //     ...
 * //   },
 * //   body: '{"templates": [...]}'
 * // }
 *
 * @throws {Error} If critical initialization fails (cache, configuration, SSM)
 */
exports.handler = async (event, context) => {

  DebugAndLog.debug('EVENT RECEIVED:', event);

  let clientRequest = null;
  let response = null;

  try {

    // >! Ensure Cold Start init is done and primed (all async complete) before continuing.
    // >! If this is a cold start, we may need to wait
    // >! If this is not a cold start then all promises will have already been resolved previously and we will move on
    await Config.promise(); // >! makes sure general config init is complete
    await Config.prime(); // >! makes sure all prime tasks (tasks that need to be completed AFTER init but BEFORE handler) are completed
    // >! If the cold start init timer is running, stop it and log. This won't run again until next cold start
    if (coldStartInitTimer.isRunning()) {
      DebugAndLog.log(coldStartInitTimer.stop(),'COLDSTART');
    }
    // >! Now that we have verified that all cold start tasks have completed we can continue handling the request

    // >! Create ClientRequest and Response from event/context
    clientRequest = new ClientRequest(event, context);
    response = new Response(clientRequest);

    // >! Origin protection (Part B). Rejections are 401, never 403 or 404: the Atlantis
    // >! distribution rewrites those two to the landing page with HTTP 200, so a
    // >! misconfiguration would look like a working site.
    // >! The guard runs first so a request that is not from the distribution reads no Users
    // >! record and writes no rate-limit counter, and reaches no router.
    // >! The application does not read the origin-secret header or compare the secret itself:
    // >! there is one implementation, in cache-data (isIngressVerified). The guard applies
    // >! only when CACHE_DATA_INGRESS_SECRET_NAME is set; an unreadable secret is unverified.
    if (IngressGuard.shouldRefuse(clientRequest)) {
      return IngressGuard.buildRefusal(response);
    }

    // >! Resolve authentication from request headers
    // >! No key = public tier; valid key = authenticated tier; invalid key = 401
    // >! The client address comes from cache-data. With CACHE_DATA_TRUSTED_PROXY_HOPS=0 it is
    // >! requestContext.identity.sourceIp, which on a Regional API is the viewer address.
    const authInfo = await AuthResolver.resolveAuth(event, clientRequest.getClientIp());

    // >! If auth resolution returned a 401 error, return immediately
    if (authInfo.error) {
      return authInfo.errorResponse;
    }

    // >! Tell the holder of a valid key when it stops working. Only an active key gets the header;
    // >! no key, an unknown key, and a refused key never reach this line with keyExpiresAt set.
    const keyHeaders = authInfo.keyExpiresAt ? { 'X-MCP-Key-Expires': authInfo.keyExpiresAt } : {};

    // >! Check rate limit before processing request
    // >! Rate limit tier and identity determined by auth resolution
    // >! Returns 429 if limit exceeded with Retry-After header
    const rateLimitCheck = await RateLimiter.checkRateLimit(event, Config.settings().rateLimits, authInfo);

    if (!rateLimitCheck.allowed) {
      // >! Await DynamoDB update before returning to ensure state is persisted
      if (rateLimitCheck.dynamoPromise) {
        await rateLimitCheck.dynamoPromise;
      }
      // >! Return 429 Too Many Requests with rate limit headers
      // >! Include Retry-After header indicating when to retry
      // >! The 429 response is built outside the shared Response, so the key header is added here too
      return RateLimiter.createRateLimitResponse(
        { ...rateLimitCheck.headers, ...keyHeaders },
        rateLimitCheck.retryAfter
      );
    }

    // >! Add rate-limit and MCP headers to the Response before routing
    for (const [name, value] of Object.entries(rateLimitCheck.headers)) {
      response.addHeader(name, value);
    }
    // >! Key expiry header (valid key only); no CORS change, same exposure as X-RateLimit-*
    for (const [name, value] of Object.entries(keyHeaders)) {
      response.addHeader(name, value);
    }
    response.addHeader('X-MCP-Version', '1.0');

    // >! Signal degraded auth status when SSM or DynamoDB was unavailable
    if (authInfo.degraded) {
      response.addHeader('X-MCP-Auth-Status', 'degraded');
    }

    // >! Delegate request processing to routing layer
    // >! Routes.process() populates the shared Response instance (void return)
    // >! Pass resolved authInfo downstream so tier-aware tools (e.g. documentation
    // >! semantic search) can gate behavior on the caller's tier. Other tools ignore
    // >! it. Only the tier is consumed downstream; identity/PII is never logged.
    await Routes.process(clientRequest, response, authInfo);

    // >! Await DynamoDB update before returning to ensure state is persisted
    if (rateLimitCheck.dynamoPromise) {
      await rateLimitCheck.dynamoPromise;
    }

    // >! Finalize and return the API Gateway response
    // >! Response.finalize() handles CORS, cache-control, execution-time, and logging
    return response.finalize();

  } catch (error) {
    const requestId = event.requestContext?.requestId || context?.awsRequestId || 'unknown';

    // >! Return sanitized error response to client
    // >! Don't expose internal implementation details
    DebugAndLog.error(`Unhandled Execution Error in Handler  Error: ${error.message}`, error.stack);

    // >! Reuse existing Response if available (linked to ClientRequest for logging)
    // >! Otherwise create standalone Response for error
    if (!response) {
      response = new Response({statusCode: 500});
    } else {
      response.setStatusCode(500);
    }
    response.addHeader('X-Request-Id', requestId);
    response.addHeader('X-MCP-Version', '1.0');
    response.setBody({
      message: 'Error initializing request - 1701-D',
      requestId: requestId
    });
    return response.finalize();
  }
};
