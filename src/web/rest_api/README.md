# JaiaBot REST API

A simple Flask-based REST API that lets you interact with JaiaBot bots and hubs over HTTP. Get status, send commands, and retrieve data - all via JSON.

## Quick Start

**Just want to get it running?** Here you go:

```bash
cd src/web/rest_api
./run.sh
```

That's it! The API is now running on `http://localhost:9092`. Try it:

```bash
# Get status of all bots and hubs
curl -X POST http://localhost:9092/jaia/v1 \
  -H "Content-Type: application/json" \
  -d '{"target": {"all": true}, "status": true}'
```

> **Note:** For development, authentication is disabled by default when using `run.sh`

## What Can It Do?

- 📊 **Query status** - Get real-time bot and hub status
- 📝 **Retrieve metadata** - Fetch hub metadata (versions, configuration, etc.)
- 📦 **Get task packets** - Pull historical task data for analysis
- 🎮 **Send commands** - Control bots (start, stop, etc.) and hubs
- 🗺️ **Plan surveys** - Turn a lane survey into a ready-to-send mission plan for each bot

## Directory Layout

Here's what's in this directory:

```
rest_api/
├── app.py                    # 🚀 Main Flask app - routes and request handling
├── run.sh                    # 🎬 Start script - use this for development!
│
├── v1/                       # Version 1 API implementation
│   └── api.py               # 💡 THIS is where you add new endpoints!
│
├── common/                   # Shared utilities (you probably won't touch these)
│   ├── api_exception.py     # Error handling
│   ├── shared_data.py       # Thread-safe data storage
│   ├── streaming_client.py  # Talks to the web portal
│   ├── target.py            # Parses "b1,b2" or "all" targets
│   └── ...
│
├── survey_planner/           # Plans lane surveys for the survey_plan action
│   ├── planner.py           # Lays out the lanes and splits them among the bots
│   ├── geodesy.py           # The turf.js functions the JCC survey planner uses, ported
│   └── limits.py            # Mission plan limits read from the DCCL options
│
└── test/                     # Tests
    ├── test.sh              # 🧪 Run all tests
    ├── short_api_test.py    # Tests JSON POST format
    ├── long_api_test.py     # Tests URL-based format
    ├── test_survey_planner.py    # Survey planner unit tests (no server needed)
    └── survey_planner_fixtures/  # Mission plans the JCC sends for each case; the planner must match them
```

**For most development, you'll only touch:**

- `v1/api.py` - Add your endpoint handlers here
- `src/lib/messages/rest_api.proto` - Define your messages here
- `test/*.py` - Add tests here

## Starting the REST API

### Development (Easy Mode)

```bash
./run.sh
```

Done! Server is running on port 9092.

### Development (Custom Options)

Need to connect to a different hub or change settings?

```bash
# Connect to a specific hub
./app.py -e "1:192.168.1.100:40000"

# Multiple hubs? No problem
./app.py -e "1:192.168.1.100:40000,2:192.168.1.101:40000"

# Different port
./app.py -b 8080

# Debug logging (helpful when things go wrong)
./app.py -l DEBUG

# All together now
./app.py -e "1:192.168.1.100:40000" -b 8080 -l DEBUG
```

**Command line options:**

- `-e` : Streaming endpoint(s) - format: `HubID:Hostname:Port` (comma-separated for multiple)
- `-b` : Port to bind Flask server (default: 9092)
- `-l` : Log level - DEBUG, INFO, WARNING, ERROR (default: WARNING)
- `-c` : Config file path (default: `/etc/jaiabot/rest_api.pb.cfg`)

### Configuration File (Optional)

You can use a config file instead of command-line arguments. Create `/etc/jaiabot/rest_api.pb.cfg`:

```protobuf
flask_bind_port: 9092

streaming_endpoint {
    hub_id: 1
    hostname: "localhost"
    port: 40000
}
```

## Authentication

The API has no key of its own. On a CloudHub it sits behind Caddy, which asks
Authelia about every request (`forward_auth`), so authenticating means holding an
Authelia session.

### Coming from `api_key`

An `api_key` sent as a query parameter or a JSON field is now ignored rather than
rejected, so an existing script keeps working — but it is no longer authenticated by
it, and on a CloudHub Caddy turns it away before it reaches the API. Replace the key
with a login:

1. **Create a user** for the client at `https://users.<base_uri>` (LLDAP; you need
   `lldap_admin` or `super_admin` to get in).

2. **Put it in one group.** The group decides how much of the API it reaches:

    | Group           | Reaches                                          |
    | --------------- | ------------------------------------------------ |
    | `rest_api_read` | `status`, `metadata`, `task_packets`, `missions` |
    | `rest_api_all`  | everything under `/jaia`                         |

3. **Log in once and keep the session cookie.** Both groups are matched with a
   `one_factor` policy, so the password alone is enough — no TOTP, no WebAuthn —
   which is what makes unattended access possible at all:

    ```bash
    curl -c jar.txt -X POST https://auth.<base_uri>/api/firstfactor \
      -H 'Content-Type: application/json' \
      -d '{"username": "reporting-client", "password": "..."}'

    curl -b jar.txt "https://run.<base_uri>/jaia/v1/status/all"
    ```

    The cookie is issued for `<base_uri>`, so the one obtained from `auth.<base_uri>`
    is sent to `run.<base_uri>` as well. It expires, and Authelia answers an expired
    session with a redirect to the portal rather than a 401 — so a long-running client
    should treat an HTML response where it expected JSON as "log in again".

One factor buys less than a person gets, deliberately. Every other rule on
`run.<base_uri>` — JCC, JCU, JDV — requires `two_factor`, so a client holding only a
password cannot reach them even with a valid session.

Nothing stands in front of the API when it is run directly: `./run.sh`, the Docker
simulator, or a hub reached over the fleet VPN are all unauthenticated.

## Running Tests

**Make sure the API server is running first!**

```bash
# Terminal 1: Start the server
./run.sh

# Terminal 2: Run tests
cd test
./test.sh
```

**Run individual tests:**

```bash
# Just the JSON POST tests
./test/short_api_test.py

# Just the URL-based tests
./test/long_api_test.py

# Test against a remote server
./test/short_api_test.py --api_host=192.168.1.100 --api_port=9092

# With HTTPS (useful for production testing)
./test/short_api_test.py --https --https-skip-verify
```

**What the tests do:**

- Send various requests to the API
- Check that responses match expected format
- Test error cases (missing fields, invalid data, etc.)
- Verify all endpoints work correctly

**Unit tests (no server needed):**

The survey planner has unit tests that run without a server. From the repository root, after `./build.sh`:

```bash
PYTHONPATH=build/amd64/share/jaiabot/python/pyjaiaprotobuf/src:src/web/rest_api \
  python3 -m unittest discover -s src/web/rest_api/test -p "test_survey_planner*.py"
```

CI runs them through CTest as `jaiabot_test_rest_api_survey_planner`.

## Adding a New Endpoint

**Let's walk through adding a new endpoint step-by-step.**

Imagine we want to add a `reboot_bot` endpoint that reboots a specific bot.

### Step 1: Define the Message in `rest_api.proto`

Edit `src/lib/messages/rest_api.proto`. This is where **all** API messages are defined.

**A) Define what your request looks like:**

```protobuf
message RebootBotRequest {
    optional bool force = 1 [
        default = false,
        (jaia.field).rest_api = {
            presence: GUARANTEED,
            doc: "Force immediate reboot without graceful shutdown"
        }
    ];
}
```

**B) Define what your response looks like:**

```protobuf
message RebootBotResult {
    required bool success = 1 [(jaia.field).rest_api.presence = GUARANTEED];
    optional string message = 2 [(jaia.field).rest_api.presence = GUARANTEED];
}
```

**C) Add the request type to `APIRequest`:**

```protobuf
message APIRequest {
    // ... existing fields ...

    oneof action {
        // ... existing actions like status, metadata, etc. ...

        // YOUR NEW ACTION - pick an unused field number (e.g., 16)
        RebootBotRequest reboot_bot = 16 [(jaia.field).rest_api = {
            presence: GUARANTEED,
            doc: "Reboot a specific bot."
            example {
                request: '{"target": {"bots": [1]}, "reboot_bot": {"force": true}}'
                response: '{"reboot_bot_result": {"success": true, "message": "Reboot command sent"}}'
            }
        }];
    }
}
```

**D) Add the response type to `APIResponse`:**

```protobuf
message APIResponse {
    // ... existing fields ...

    oneof action {
        // ... existing responses like status, metadata, etc. ...

        // YOUR NEW RESPONSE - use the same field number as the request (16)
        RebootBotResult reboot_bot_result = 16 [(jaia.field).rest_api = {
            presence: GUARANTEED,
            doc: "Result of reboot_bot action."
        }];
    }
}
```

**💡 Pro Tips:**

- Field numbers must be unique within each message
- Use `presence: GUARANTEED` so the field always shows up in JSON (even if empty)
- The `doc` field is used for auto-generated documentation
- Define your request/response messages (A & B) before adding them to APIRequest/APIResponse (C & D)
- Look at existing actions (like `command` or `status`) as examples

### Step 2: Rebuild the Proto Files

The `.proto` file needs to be compiled to Python code:

```bash
cd /path/to/jaiabot
./build.sh
```

This regenerates `rest_api_pb2.py` with your new messages. You'll import these in your Python code.

### Step 3: Implement the Handler

Now the fun part! Add your handler function to `v1/api.py`:

```python
def reboot_bot(jaia_request):
    """Handle reboot_bot requests."""
    jaia_response = jaiabot.messages.rest_api_pb2.APIResponse()

    # Get the parameters from the request
    force_reboot = jaia_request.reboot_bot.force

    # Figure out which bots to reboot
    bots_to_reboot = []
    hubs_to_use = []

    with common.shared_data.data_lock:
        if jaia_request.target.all:
            # Reboot all known bots
            bots_to_reboot = list(common.shared_data.data.bots.keys())
        else:
            # Only reboot the requested bots (if we know about them)
            bots_to_reboot = [
                bot_id for bot_id in jaia_request.target.bots
                if bot_id in common.shared_data.data.bots.keys()
            ]

        # Figure out which hubs to send through
        if not jaia_request.target.hubs:
            hubs_to_use = list(common.shared_data.data.hubs.keys())
        else:
            hubs_to_use = [
                hub_id for hub_id in jaia_request.target.hubs
                if hub_id in common.shared_data.data.hubs.keys()
            ]

    # Send reboot command to each bot via each hub
    for hub_id in hubs_to_use:
        for bot_id in bots_to_reboot:
            # Create the message to send to the portal
            # (You'd need to define this in portal.proto too)
            client_msg = jaiabot.messages.portal_pb2.ClientToPortalMessage()
            # ... populate your reboot command here ...

            # Send it!
            send_client_to_portal_message(hub_id, client_msg)

    # Build the response
    if bots_to_reboot:
        jaia_response.reboot_bot_result.success = True
        jaia_response.reboot_bot_result.message = f"Reboot sent to {len(bots_to_reboot)} bot(s)"
        jaia_response.target.bots.extend(bots_to_reboot)
        jaia_response.target.hubs.extend(hubs_to_use)
    else:
        jaia_response.reboot_bot_result.success = False
        jaia_response.reboot_bot_result.message = "No bots found to reboot"

    return jaia_response
```

**🔑 Key Points:**

1. **Function name = action name**: The function `reboot_bot` matches the proto field name `reboot_bot`
2. **Auto-discovery**: You don't register it anywhere - `app.py` finds it automatically via `globals()`
3. **Thread safety**: Always use `with common.shared_data.data_lock:` when reading/writing shared data
4. **Return a response**: Always return an `APIResponse` with your result field populated
5. **Handle targets**: Check if `target.all` is set, or process specific `target.bots`/`target.hubs`

**Common Patterns:**

```python
# Read-only endpoint (like status)
with common.shared_data.data_lock:
    data = common.shared_data.data.bots[bot_id]
    # ... use the data ...

# Send command to portal
client_msg = jaiabot.messages.portal_pb2.ClientToPortalMessage()
client_msg.your_command.CopyFrom(your_command)
send_client_to_portal_message(hub_id, client_msg)

# Raise an error
raise APIException(
    jaiabot.messages.rest_api_pb2.API_ERROR__INVALID_TARGET,
    "Bot 99 not found"
)
```

### Step 4: Add Tests

Add a test to `test/short_api_test.py`:

```python
# At the bottom of the file, add:

print("Testing reboot_bot...")
run_request(
    {"target": {"bots": [1]}, "reboot_bot": {"force": True}},
    expected_response_subset={
        "request": {"reboot_bot": {"force": True}},
        "reboot_bot_result": {"success": True}
    }
)
```

And in `test/long_api_test.py`:

```python
# Test the URL-based format
run_request(
    "/jaia/v1/reboot_bot/b1",
    {"force": True},
    expected_response_subset={
        "reboot_bot_result": {"success": True}
    }
)
```

**Test both success and failure cases:**

```python
# Success case
run_request(
    {"target": {"bots": [1]}, "reboot_bot": {}},
    expected_response_subset={"reboot_bot_result": {"success": True}}
)

# Error case - missing required field (if you have one)
run_request(
    {"target": {"all": True}, "reboot_bot": {}},  # missing something
    expected_response_subset={"error": {"code": "API_ERROR__REQUEST_NOT_INITIALIZED"}}
)
```

### Step 5: Test It!

```bash
# Terminal 1: Start server
./run.sh

# Terminal 2: Run your test
cd test
./test.sh
```

### Step 6: Try It Manually

```bash
# Using the short format (JSON POST)
curl -X POST http://localhost:9092/jaia/v1 \
  -H "Content-Type: application/json" \
  -d '{
    "target": {"bots": [1]},
    "reboot_bot": {"force": true}
  }'

# Using the long format (URL-based)
curl -X POST http://localhost:9092/jaia/v1/reboot_bot/b1 \
  -H "Content-Type: application/json" \
  -d '{"force": true}'

# Or even simpler with GET (for simple actions)
curl "http://localhost:9092/jaia/v1/reboot_bot/b1?force=true"
```

### 📚 Learn by Example

The best way to learn? Look at existing endpoints in `v1/api.py`:

- **`status()`** - Simple read-only query, good starting point
- **`command()`** - Sending commands to bots, handles targets well
- **`task_packets()`** - Query with parameters, good for data retrieval
- **`metadata()`** - Shows error handling with `APIException`

## API Usage Examples

The API supports two formats: **short** (JSON POST) and **long** (URL-based).

### Short Format (JSON POST) - Recommended for Complex Requests

**Get status:**

```bash
curl -X POST http://localhost:9092/jaia/v1 \
  -H "Content-Type: application/json" \
  -d '{"target": {"all": true}, "status": true}'
```

**Send a command:**

```bash
curl -X POST http://localhost:9092/jaia/v1 \
  -H "Content-Type: application/json" \
  -d '{
    "target": {"bots": [1, 2]},
    "command": {"type": "STOP"}
  }'
```

**Query task packets:**

```bash
curl -X POST http://localhost:9092/jaia/v1 \
  -H "Content-Type: application/json" \
  -d '{
    "target": {"bots": [1]},
    "task_packets": {
      "start_time": 1722797666581176,
      "end_time": 1722970466581176
    }
  }'
```

### Long Format (URL-based) - Quick & Easy for Simple Requests

**Pattern:** `/jaia/v1/<action>/<target>[?params]`

**Examples:**

```bash
# Get status of all bots/hubs
curl "http://localhost:9092/jaia/v1/status/all"

# Get status of specific bots
curl "http://localhost:9092/jaia/v1/status/b1,b2"

# Get status of specific hubs
curl "http://localhost:9092/jaia/v1/status/h1"

# Command with JSON body
curl -X POST http://localhost:9092/jaia/v1/command/b1,b2 \
  -H "Content-Type: application/json" \
  -d '{"type": "STOP"}'

# GET with query params (for simple types)
curl "http://localhost:9092/jaia/v1/status/all?bot=1"
```

**Target Syntax:**

- `all` - All bots and hubs
- `b1,b2,b3` - Specific bots (use b prefix with bot IDs)
- `h1,h2` - Specific hubs (use h prefix with hub IDs)
- `b1,b2,h1` - Mix of bots and hubs

## Planning a Survey

The `survey_plan` action plans a lane survey the way the JCC survey planner does and returns one mission plan per bot. It doesn't send anything: send each mission plan to its bot with the `command` action.

```bash
curl -X POST http://localhost:9092/jaia/v1 \
  -H "Content-Type: application/json" \
  -d '{
    "target": {"all": true},
    "survey_plan": {
      "mission_start": {"lat": 41.6612, "lon": -71.2735},
      "mission_end": {"lat": 41.6610, "lon": -71.2738},
      "lanes": {
        "centerline_start": {"lat": 41.6615, "lon": -71.2730},
        "centerline_end": {"lat": 41.6624, "lon": -71.2730},
        "num_lanes": 2, "lane_spacing": 20, "point_spacing": 25
      },
      "survey_task": {"type": "SURFACE_DRIFT", "surface_drift": {"drift_time": 10}},
      "speeds": {"transit": 2, "stationkeep_outer": 1}
    }
  }'
```

The response has `survey_plan_result.bot_plans`, one `{bot_id, plan}` per bot. To run a mission, send its mission plan to the bot as a `MISSION_PLAN` command:

```bash
curl -X POST http://localhost:9092/jaia/v1/command/b1 \
  -H "Content-Type: application/json" \
  -d '{"type": "MISSION_PLAN", "plan": <the mission plan>}'
```

Here `<the mission plan>` is the `plan` from bot 1's entry in `bot_plans`.

On a CloudHub, only the `rest_api_all` group reaches `survey_plan`.

### Which bots get a mission

- Listed bots (`"bots": [1, 2]` or `/survey_plan/b1,b2`) are planned for whether or not they have reported.
- `all` plans for every bot whose status arrived in the last 30 s, as the JCC does when it assigns a survey. If none has, the request fails with `API_ERROR__INVALID_TARGET`.
- The response's `target.bots` lists the bots planned for, in ascending ID order.
- Each bot gets a run of adjacent lanes, the lowest bot ID the lanes nearest the mission start. When the lanes don't divide evenly, the first bots take one lane more. With more bots than lanes, the bots left over are listed in `idle_bot_ids`.

### Required fields and defaults

Units are meters, seconds, meters per second and degrees.

| Field                                        | Required | If not set                                    |
| -------------------------------------------- | -------- | --------------------------------------------- |
| `mission_start`, `mission_end`               | yes      |                                               |
| `lanes` (all five fields)                    | yes      |                                               |
| `survey_task`                                | yes      |                                               |
| `speeds.transit`, `speeds.stationkeep_outer` | yes      |                                               |
| `start_task`                                 | no       | no task at the mission start                  |
| `end_task`                                   | no       | `survey_task` at the last point of every lane |
| `safety_return`                              | no       | no safety return                              |
| `repeats`                                    | no       | 1                                             |
| `mission_name`                               | no       | empty                                         |

Every parameter a task's type uses must be set, in `survey_task`, `start_task` and `end_task` alike:

| Task type          | Parameters that must be set                                                                                              |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------ |
| `DIVE`             | `dive.max_depth`, `dive.depth_interval`, `dive.hold_time`, `surface_drift.drift_time`                                    |
| `SURFACE_DRIFT`    | `surface_drift.drift_time`                                                                                               |
| `CONSTANT_HEADING` | `constant_heading.constant_heading`, `constant_heading.constant_heading_time`, `constant_heading.constant_heading_speed` |
| `STATION_KEEP`     | `station_keep.station_keep_time`                                                                                         |
| `NONE`             | none                                                                                                                     |

Other task types, such as `STORM_CTD_PROFILE`, are refused. `start_pam` and `dive.bottom_dive` are optional. Parameters of other task types are dropped from the mission plans. For a dive without stops, set `dive.depth_interval` to `dive.max_depth`; values below 0.1 m are refused.

### Limits

A mission plan over a limit is refused, not cut down to fit as the JCC does:

- **80 waypoints per bot**, counting the mission start and end. A lane gets a point every `point_spacing` from its start, short of its end; a bot's lanes share one mission start and end. Use a wider point spacing, a shorter centerline or more bots.
- **7 lanes per bot.** Target more bots or plan fewer lanes.

Both fail with `API_ERROR__PLAN_EXCEEDS_LIMIT`, naming the bot or the lane count. These fail with `API_ERROR__INVALID_PARAMETER`:

- a value outside the bounds the radio messages allow, such as `repeats` outside 1 to 100;
- a `mission_name` over 64 bytes of UTF-8;
- no `lanes`, a `num_lanes` of 0, a `point_spacing` under 1 m, a `lane_spacing` of 0 with more than one lane, or a centerline that starts and ends at the same point;
- a missing speed or task parameter, or a task type the table above doesn't list.

A missing field the proto marks `required` fails earlier, with `API_ERROR__REQUEST_NOT_INITIALIZED`.

### What it doesn't do

- **Exclusion zones are not considered.** Keeping the lanes clear of them is up to the client.
- **Lanes across the antimeridian** get their longitudes wrapped into -180 to 180.

### Matching the JCC

`test/test_survey_planner.py` checks the planner against mission plans made by the JCC's own survey planner, in `test/survey_planner_fixtures/`. The Jest test `src/web/data/survey_planner/__tests__/survey-plan-fixtures.test.ts` makes them by stepping the JCC planner through the states an operator goes through, and fails if its output differs from the committed files.

After a deliberate change to the JCC survey planner, regenerate the fixtures:

```bash
cd src/web
REGENERATE_SURVEY_FIXTURES=1 npm test -- survey-plan-fixtures
```

Check that the fixture diff shows the change you meant, then port it to `survey_planner/` until `test_survey_planner.py` passes again.

## How It Works (Under the Hood)

**Threading Model:**

```
┌─────────────────┐
│  Flask Server   │  ← Main thread: handles HTTP requests
│   (port 9092)   │
└────────┬────────┘
         │
         ├─→ Shared Data (thread-safe with lock)
         │   ├─ Bot status
         │   ├─ Hub status
         │   └─ Task packets
         │
         └─→ Streaming Thread(s) ← One per hub
             └─ Talks to web portal (async)
```

**Request Flow:**

```
1. HTTP Request → Flask (app.py)
2. Parse JSON → Protobuf (APIRequest)
3. Validate the request
4. Forward to handler (v1/api.py)
5. Handler does the work:
   - Read from shared_data, OR
   - Send command to portal via queue
6. Build response (APIResponse)
7. Convert to JSON → send back to client
```

**Error Codes:**

The API returns these error codes (defined in `rest_api.proto`):

| Code                                          | Meaning                         |
| --------------------------------------------- | ------------------------------- |
| `API_ERROR__UNSUPPORTED_API_VERSION`          | Wrong version (use v1)          |
| `API_ERROR__INVALID_ACTION`                   | Action doesn't exist            |
| `API_ERROR__COULD_NOT_PARSE_API_REQUEST_JSON` | Malformed JSON                  |
| `API_ERROR__REQUEST_NOT_INITIALIZED`          | Missing required fields         |
| `API_ERROR__INVALID_TARGET`                   | Invalid bot/hub ID              |
| `API_ERROR__NOT_IMPLEMENTED`                  | Action exists but not coded yet |
| `API_ERROR__INTERNAL_ERROR`                   | Unexpected fault in the API     |
| `API_ERROR__INVALID_PARAMETER`                | A value can't be used           |
| `API_ERROR__PLAN_EXCEEDS_LIMIT`               | A planned mission is too big    |

## Troubleshooting

### "Address already in use" / Port 9092 already taken

```bash
# Find what's using the port
sudo lsof -i :9092

# Kill it
kill <PID>

# Or use a different port
./app.py -b 8080
```

### Server starts but requests timeout

The streaming endpoint (web portal) probably isn't running or isn't reachable.

```bash
# Check if portal is up
nc -zv localhost 40000

# Try with verbose logging to see what's happening
./app.py -l DEBUG
```

### Tests fail

```bash
# Make sure server is running first!
./run.sh

# In another terminal
cd test && ./test.sh
```

### "ImportError: No module named jaiabot.messages"

The proto files haven't been built yet:

```bash
cd /path/to/jaiabot
./build.sh
```

### Getting empty responses `{}`

Check your handler function:

- Does the function name match the proto field name exactly?
- Are you populating the response object?
- Are you returning the response?

Enable debug logging to see what's happening:

```bash
./app.py -l DEBUG
```

## Tips & Tricks

**Quick debugging:**

```bash
# See all requests/responses in real-time
./app.py -l DEBUG

# Pretty-print JSON responses
curl ... | python3 -m json.tool
```

**Working with targets:**

```python
# In your handler function

# All bots
if jaia_request.target.all:
    bots = list(common.shared_data.data.bots.keys())

# Specific bots (only ones we know about)
else:
    bots = [
        bot_id for bot_id in jaia_request.target.bots
        if bot_id in common.shared_data.data.bots.keys()
    ]
```

**Useful references:**

- See how existing endpoints work: look at `status()`, `command()`, etc. in `v1/api.py`
- Proto message definitions: `src/lib/messages/rest_api.proto`
- Test examples: `test/short_api_test.py` and `test/long_api_test.py`

---

**Questions?** Check the existing implementations in `v1/api.py` - they're the best documentation!
