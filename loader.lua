--[[
    Infinite Yield Plugin Store
    https://iyplugins.pages.dev

    Browse, install and remove community plugins in game. Starts Infinite Yield when it is not running.
]]

local HttpService = game:GetService("HttpService")
local UserInputService = game:GetService("UserInputService")
local CoreGui = game:GetService("CoreGui")
local TweenService = game:GetService("TweenService")
local LocalPlayer = game:GetService("Players").LocalPlayer

local SITE = "https://iyplugins.pages.dev"
local INFINITE_YIELD = "https://raw.githubusercontent.com/EdgeIY/infiniteyield/master/source"
local GUI_NAME = "IYStoreUI"
local CACHE_FILE = "iy_store_cache.json"
-- Which post each plugin file came from. Many posts share a file name, so the name alone can't tell.
local OWNERS_FILE = "iy_store_installed.json"
local IY_WAIT = 30
local COMMAND_SCAN_LIMIT = 200 * 1024

local genv = getgenv and getgenv() or _G

---------------------------------------------------------------------------------------------------
-- Infinite Yield
---------------------------------------------------------------------------------------------------

-- Deferred so the store UI is built first. Skipped when Infinite Yield is already running, since
-- its source would be downloaded only to return immediately.
local iyLoading = false
if not (IY_LOADED or genv.IY_LOADED) or _G.IY_DEBUG then
    iyLoading = true
    task.defer(function()
        local ok, err = pcall(function()
            loadstring(game:HttpGet(INFINITE_YIELD))()
        end)
        iyLoading = false
        if not ok then warn("[Plugin Store] Infinite Yield did not start: " .. tostring(err)) end
    end)
end

local function iyAdd()
    return addPlugin or genv.addPlugin or (shared and shared.addPlugin)
end

local function iyDelete()
    return deletePlugin or genv.deletePlugin or (shared and shared.deletePlugin)
end

local function iyPlugins()
    local list = PluginsTable or genv.PluginsTable
    return type(list) == "table" and list or nil
end

---------------------------------------------------------------------------------------------------
-- Files
---------------------------------------------------------------------------------------------------

local function readJson(path)
    if not (isfile and readfile) then return nil end
    local ok, data = pcall(function()
        return isfile(path) and HttpService:JSONDecode(readfile(path)) or nil
    end)
    return ok and type(data) == "table" and data or nil
end

local function writeJson(path, data)
    if writefile then
        pcall(function() writefile(path, HttpService:JSONEncode(data)) end)
    end
end

local owners = readJson(OWNERS_FILE) or {}

-- What is on disk, by file name: false, or the size when it had to be read. Emptied on every change.
local disk = {}

local function onDisk(name)
    if disk[name] == nil then
        local ok, found = pcall(function() return isfile ~= nil and isfile(name) end)
        disk[name] = ok and found and true or false
    end
    return disk[name] ~= false
end

local function sizeOnDisk(name)
    if type(disk[name]) ~= "number" then
        local ok, text = pcall(function() return readfile(name) end)
        disk[name] = ok and type(text) == "string" and #text or -1
    end
    return disk[name]
end

---------------------------------------------------------------------------------------------------
-- Network
---------------------------------------------------------------------------------------------------

local function fetch(url)
    local problem
    for attempt = 1, 2 do
        local ok, body = pcall(function() return game:HttpGet(url) end)
        if ok and type(body) == "string" and body ~= "" then return body end
        problem = ok and "The answer was empty." or tostring(body)
        if attempt == 1 then task.wait(0.5) end
    end
    return nil, problem
end

-- A missing file can come back as a web page. Saving that would leave a broken plugin behind.
local sources = {}
local function fetchPluginFile(file)
    if sources[file.url] then return sources[file.url] end
    local body, problem = fetch(file.url)
    if not body then return nil, problem end
    local start = body:sub(1, 200):lower():gsub("^%s+", "")
    if start:find("^<!doctype") or start:find("^<html") then
        return nil, "The file is not on the server."
    end
    sources[file.url] = body
    return body
end

local IMAGE_FOLDER = "iy_store_images"

-- Keyed on the whole URL: many images share a file name or carry a query string.
local function imagePath(url)
    local hash = 5381
    for i = 1, #url do
        hash = (hash * 33 + url:byte(i)) % 4294967296
    end
    local ext = url:gsub("[?#].*$", ""):match("%.(%w+)$") or "png"
    local folder = isfolder and isfolder(IMAGE_FOLDER) and IMAGE_FOLDER .. "/" or "iy_store_"
    return string.format("%s%08x.%s", folder, hash, ext)
end

pcall(function()
    if not isfolder(IMAGE_FOLDER) then makefolder(IMAGE_FOLDER) end
end)

local function isPicture(data)
    return data:sub(1, 4) == "\137PNG" or data:sub(1, 3) == "\255\216\255"
end

-- Each picture is fetched once: an asset, false when it can't be shown, or the callbacks waiting for it.
local images = {}
local function loadImage(url, done)
    local known = images[url]
    if type(known) == "table" then
        table.insert(known, done)
        return
    elseif known ~= nil then
        done(known or nil)
        return
    end
    images[url] = { done }
    task.spawn(function()
        local ok, asset = pcall(function()
            local path = imagePath(url)
            if not isfile(path) then
                local data = assert(fetch(url))
                assert(isPicture(data), "not a picture")
                writefile(path, data)
            end
            return getcustomasset(path)
        end)
        local waiting = images[url]
        images[url] = ok and asset or false
        for _, callback in ipairs(waiting) do pcall(callback, ok and asset or nil) end
    end)
end

local function applyImage(url, targets, onFail)
    loadImage(url, function(asset)
        if not asset then
            if onFail then onFail() end
            return
        end
        for _, target in ipairs(targets) do target.Image = asset end
    end)
end

---------------------------------------------------------------------------------------------------
-- Theme
---------------------------------------------------------------------------------------------------

-- Infinite Yield's own colours: the live ones when it is running, else the ones in its save, else its
-- defaults. A custom theme therefore carries over to the store.
local C = {}
do
    local save = readJson("IY_FE.iy") or {}
    local function shade(name, live, r, g, b)
        live = live or genv[name]
        if typeof(live) == "Color3" then return live end
        local stored = save[name]
        if type(stored) == "table" and tonumber(stored[1]) and tonumber(stored[2]) and tonumber(stored[3]) then
            return Color3.new(tonumber(stored[1]), tonumber(stored[2]), tonumber(stored[3]))
        end
        return Color3.fromRGB(r, g, b)
    end
    local function mix(a, b, amount)
        return Color3.new(a.R + (b.R - a.R) * amount, a.G + (b.G - a.G) * amount, a.B + (b.B - a.B) * amount)
    end
    local function light(color)
        return color.R * 0.3 + color.G * 0.59 + color.B * 0.11
    end

    C.back = shade("currentShade1", currentShade1, 36, 36, 37)
    C.panel = shade("currentShade2", currentShade2, 46, 46, 47)
    C.button = shade("currentShade3", currentShade3, 78, 78, 79)
    C.scroll = shade("currentScroll", currentScroll, 78, 78, 79)
    C.text = shade("currentText1", currentText1, 255, 255, 255)
    local second = shade("currentText2", currentText2, 0, 0, 0)

    C.muted = mix(C.text, C.panel, 0.35)
    C.rowHover = mix(C.panel, C.button, 0.4)
    C.buttonHover = mix(C.button, C.text, 0.15)
    -- Whichever of the two text colours can be read on a button.
    C.buttonText = math.abs(light(C.text) - light(C.button)) >= math.abs(light(second) - light(C.button)) and C.text or second
    -- The red of the Infinite Yield logo, dark enough for white text.
    C.accent = Color3.fromRGB(200, 56, 53)
    C.accentHover = Color3.fromRGB(219, 74, 70)
    C.onAccent = Color3.fromRGB(255, 255, 255)
    C.isLight = light(C.back) > 0.5
    C.warn = light(C.panel) < 0.5 and Color3.fromRGB(242, 183, 92) or Color3.fromRGB(140, 80, 0)
end

local function hex(color)
    return string.format("#%02X%02X%02X", math.round(color.R * 255), math.round(color.G * 255), math.round(color.B * 255))
end
local MUTED_TAG = "<font color='" .. hex(C.muted) .. "'>"

---------------------------------------------------------------------------------------------------
-- Text
---------------------------------------------------------------------------------------------------

local function encodePath(name)
    return (name:gsub("[^%w%-_%.]", function(char)
        return string.format("%%%02X", char:byte())
    end))
end

local ENTITIES = { ["&"] = "&amp;", ["<"] = "&lt;", [">"] = "&gt;", ['"'] = "&quot;", ["'"] = "&apos;" }
local function escape(text)
    return (text:gsub("[&<>\"']", ENTITIES))
end

local function wrap(open, close)
    return function(inner, inline) return open .. inline(inner) .. close end
end

local function mono(text)
    return "<font face='RobotoMono' size='14'>" .. escape(text) .. "</font>"
end

-- Discord's inline Markdown. Every rule renders its own contents, so tags always nest; Roblox shows
-- the raw markup of a label whose tags overlap.
local INLINE = {
    { "`([^`\n]+)`", mono },
    { "%[([^%]\n]+)%]%(<?https?://[^%s%)>]+>?%)", wrap("<u>", "</u>") },
    { "<?(https?://[^%s<>\"'`%)%]|*]+)>?", function(url) return "<u>" .. escape(url) .. "</u>" end },
    { "<a?:([%w_]+):%d+>", function(name) return ":" .. name .. ":" end },
    { "<@&%d+>", function() return "@role" end },
    { "<@!?%d+>", function() return "@user" end },
    { "<#%d+>", function() return "#channel" end },
    { "||(..-)||", wrap(MUTED_TAG .. "[Spoiler: ", "]</font>") },
    { "%*%*%*(..-)%*%*%*", wrap("<b><i>", "</i></b>") },
    { "%*%*(..-)%*%*", wrap("<b>", "</b>") },
    { "__(..-)__", wrap("<u>", "</u>") },
    { "~~(..-)~~", wrap("<s>", "</s>") },
    { "%*([^%*\n]+)%*", wrap("<i>", "</i>") },
    { "%f[%w_]_([^_\n]+)_%f[^%w_]", wrap("<i>", "</i>") },
}

local function inline(text)
    local out = {}
    while text ~= "" do
        local first, last, capture, build
        for _, rule in ipairs(INLINE) do
            local s, e, c = text:find(rule[1])
            if s and (not first or s < first) then
                first, last, capture, build = s, e, c, rule[2]
            end
        end
        if not first then
            table.insert(out, escape(text))
            break
        end
        table.insert(out, escape(text:sub(1, first - 1)))
        table.insert(out, build(capture, inline))
        text = text:sub(last + 1)
    end
    return table.concat(out)
end

local BLOCKS = {
    { "^%s*###%s+(.+)", "<font size='17'><b>", "</b></font>" },
    { "^%s*##%s+(.+)", "<font size='18'><b>", "</b></font>" },
    { "^%s*#%s+(.+)", "<font size='20'><b>", "</b></font>" },
    { "^%s*%-#%s+(.+)", "<font size='14' color='" .. hex(C.muted) .. "'>", "</font>" },
    { "^%s*>>>%s*(.+)", MUTED_TAG .. "<i>", "</i></font>" },
    { "^%s*>%s+(.+)", MUTED_TAG .. "<i>", "</i></font>" },
    { "^%s*[%-%*]%s+(.+)", "•  ", "" },
}

local function richLine(line)
    for _, block in ipairs(BLOCKS) do
        local text = line:match(block[1])
        if text then return block[2] .. inline(text) .. block[3] end
    end
    return inline(line)
end

local function markdown(text)
    if type(text) ~= "string" then return "" end
    text = text:gsub("\r", ""):gsub("^%s+", ""):gsub("%s+$", "")
    local out, at = {}, 1
    local function prose(part)
        part = part:gsub("^\n", ""):gsub("\n$", "")
        if part == "" then return end
        for line in (part .. "\n"):gmatch("(.-)\n") do
            table.insert(out, richLine(line))
        end
    end
    while true do
        local s, e, code = text:find("```(.-)```", at)
        if not s then break end
        prose(text:sub(at, s - 1))
        code = code:gsub("^[%w+-]+\n", ""):gsub("^\n+", ""):gsub("%s+$", "")
        table.insert(out, mono(code))
        at = e + 1
    end
    prose(text:sub(at))
    return table.concat(out, "\n")
end

local function formatBytes(bytes)
    if bytes < 1024 then return bytes .. " B" end
    if bytes < 1024 * 1024 then return string.format("%.1f KB", bytes / 1024) end
    return string.format("%.1f MB", bytes / 1024 / 1024)
end

local MONTHS = { "Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec" }
local function formatDate(iso)
    local year, month, day = tostring(iso):match("^(%d+)%-(%d+)%-(%d+)")
    local name = MONTHS[tonumber(month)]
    return name and name .. " " .. tonumber(day) .. ", " .. year or "Unknown date"
end

local function plural(count, one)
    return count .. " " .. one .. (count == 1 and "" or "s")
end

-- The commands in a plugin's table, as Infinite Yield would list them.
local function findCommands(code)
    local LIST = "ListName[\"']?%s*%]?%s*=%s*([\"'])([^\n]-)%1"
    local ABOUT = "Description[\"']?%s*%]?%s*=%s*([\"'])([^\n]-)%1"
    local found, at = {}, 1
    while true do
        local s, e, _, usage = code:find(LIST, at)
        if not s then break end
        local nextStart = code:find(LIST, e + 1)
        local _, about = code:sub(e + 1, math.min(nextStart or #code, e + 1200)):match(ABOUT)
        if usage:find("%S") then table.insert(found, { usage = usage, about = about or "" }) end
        at = e + 1
    end
    return found
end

---------------------------------------------------------------------------------------------------
-- Catalogue
---------------------------------------------------------------------------------------------------

local all = {}
local sharedNames = {}
local busy, failed = {}, {}

-- Derived once per plugin when the catalogue loads, instead of on every draw and search.
local function prepare(p)
    local files, titles, bytes = {}, {}, 0
    for _, f in ipairs(p.files or {}) do
        local base = f.filename:match("^(.*)%.[iI][yY]$") or f.filename:match("^(.*)%.[lL][uU][aA]$")
        -- Infinite Yield only opens names ending in a lower case ".iy", and keeps its save in IY_FE.iy.
        if base and base:lower() ~= "iy_fe" and not base:find("[/\\]") then
            table.insert(files, {
                name = base .. ".iy",
                size = f.size,
                url = f.url:find("^https?://") and f.url
                    or SITE .. "/plugins/" .. p.id .. "/" .. encodePath(f.filename),
            })
            table.insert(titles, base)
            bytes = bytes + (f.size or 0)
        end
    end
    local author = type(p.author) == "table" and p.author or {}
    p._files = files
    p._bytes = bytes
    p._title = #titles > 0 and table.concat(titles, ", ") or p.name or "Untitled"
    p._author = author.name or "Unknown"
    p._date = formatDate(p.date)
    -- Discord serves any power of two; a small one is plenty for a 40 px square.
    p._avatar = type(author.avatar) == "string" and author.avatar:gsub("%?.*$", ""):gsub("%.gif$", ".png") .. "?size=64" or nil
    p._sort = type(p.date) == "string" and p.date or ""
    p._name = (p._title .. " " .. (p.name or "")):lower()
    p._person = (p._author .. " " .. (author.username or "")):lower()
    p._about = type(p.description) == "string" and p.description:lower() or ""
end

local function setCatalogue(raw)
    local ok, list = pcall(function()
        local kept = {}
        for _, p in ipairs(HttpService:JSONDecode(raw).plugins) do
            -- One malformed entry must not take the whole store down.
            if pcall(prepare, p) and #p._files > 0 then table.insert(kept, p) end
        end
        assert(#kept > 0, "empty catalogue")
        -- ISO 8601 dates in a single timezone sort correctly as strings.
        table.sort(kept, function(a, b) return a._sort > b._sort end)
        return kept
    end)
    if not ok then return false end
    all, sharedNames = list, {}
    for index, p in ipairs(all) do
        p._index = index
        for _, file in ipairs(p._files) do
            local key = file.name:lower()
            sharedNames[key] = (sharedNames[key] or 0) + 1
        end
    end
    return true
end

-- "got" when this plugin's files are installed, "other" when a different plugin holds the same file
-- name, "none" otherwise.
local function stateOf(p)
    local got = 0
    for _, file in ipairs(p._files) do
        if onDisk(file.name) then
            local key = file.name:lower()
            local mine
            if owners[key] then
                mine = owners[key] == p.id
            else
                -- Added by hand or by an older store.
                mine = sharedNames[key] == 1 or sizeOnDisk(file.name) == file.size
            end
            if not mine then return "other" end
            got = got + 1
        end
    end
    return got > 0 and got == #p._files and "got" or "none"
end

local SORTS = { "Newest", "Oldest", "Name", "Author" }
local COMPARE = {
    Oldest = function(a, b) return a._index > b._index end,
    Name = function(a, b)
        if a._name ~= b._name then return a._name < b._name end
        return a._index < b._index
    end,
    Author = function(a, b)
        if a._person ~= b._person then return a._person < b._person end
        return a._index < b._index
    end,
}

-- `author:name` narrows to one person; otherwise every word has to appear somewhere.
local function search(query, installedOnly, sort)
    query = query:lower():gsub("^%s+", ""):gsub("%s+$", "")
    local person = query:match("^author:%s*(.+)$")
    local words = {}
    if not person then
        for word in query:gmatch("%S+") do table.insert(words, word) end
    end

    local found, score = {}, {}
    for _, p in ipairs(all) do
        local points = 0
        if person and not p._person:find(person, 1, true) then points = nil end
        for _, word in ipairs(words) do
            local at = p._name:find(word, 1, true)
            if at == 1 then points = points + 4
            elseif at then points = points + 3
            elseif p._person:find(word, 1, true) then points = points + 2
            elseif p._about:find(word, 1, true) then points = points + 1
            else points = nil break end
        end
        if points and (not installedOnly or stateOf(p) == "got") then
            table.insert(found, p)
            score[p] = points
        end
    end

    if COMPARE[sort] then
        table.sort(found, COMPARE[sort])
    elseif #words > 0 then
        table.sort(found, function(a, b)
            if score[a] ~= score[b] then return score[a] > score[b] end
            return a._index < b._index
        end)
    end
    return found
end

---------------------------------------------------------------------------------------------------
-- UI helpers
---------------------------------------------------------------------------------------------------

local SEMI, REGULAR = Enum.Font.SourceSansSemibold, Enum.Font.SourceSans
local HOVER = TweenInfo.new(0.08, Enum.EasingStyle.Quad, Enum.EasingDirection.Out)
local SLIDE = TweenInfo.new(0.16, Enum.EasingStyle.Quad, Enum.EasingDirection.Out)
local LEFT, MIDDLE_X = Enum.TextXAlignment.Left, Enum.TextXAlignment.Center

-- Flat and square, like every Infinite Yield window.
local function new(class, parent, props)
    local object = Instance.new(class)
    if object:IsA("GuiObject") then object.BorderSizePixel = 0 end
    for key, value in pairs(props) do object[key] = value end
    -- Parented last, so Roblox lays the object out once instead of once per property.
    object.Parent = parent
    return object
end

local function label(parent, props)
    local object = new("TextLabel", nil, {
        BackgroundTransparency = 1,
        Font = REGULAR,
        TextSize = 16,
        TextColor3 = C.text,
        TextXAlignment = LEFT,
    })
    for key, value in pairs(props) do object[key] = value end
    object.Parent = parent
    return object
end

local function animate(object, info, props)
    TweenService:Create(object, info, props):Play()
end

-- Buttons change colour with their state, so hovering reads the attributes when it fires.
local function paint(button, rest, over, ink)
    button:SetAttribute("rest", rest)
    button:SetAttribute("over", over)
    button.BackgroundColor3 = rest
    button.TextColor3 = ink
end

local function button(parent, props, rest, over, ink)
    local object = new("TextButton", nil, { AutoButtonColor = false, Font = REGULAR, TextSize = 16, Text = "" })
    for key, value in pairs(props) do object[key] = value end
    paint(object, rest, over, ink)
    object.MouseEnter:Connect(function() animate(object, HOVER, { BackgroundColor3 = object:GetAttribute("over") }) end)
    object.MouseLeave:Connect(function() animate(object, HOVER, { BackgroundColor3 = object:GetAttribute("rest") }) end)
    object.Parent = parent
    return object
end

---------------------------------------------------------------------------------------------------
-- Window
---------------------------------------------------------------------------------------------------

local function hiddenGui()
    local ok, holder = pcall(function() return gethui() end)
    return ok and typeof(holder) == "Instance" and holder or nil
end

for _, holder in ipairs({ CoreGui, LocalPlayer:FindFirstChild("PlayerGui") or CoreGui, hiddenGui() }) do
    pcall(function()
        local existing = holder:FindFirstChild(GUI_NAME)
        if existing then existing:Destroy() end
    end)
end

local gui = Instance.new("ScreenGui")
gui.Name = GUI_NAME
gui.ResetOnSpawn = false
gui.ZIndexBehavior = Enum.ZIndexBehavior.Sibling
gui.DisplayOrder = 100
pcall(function() gui.Parent = hiddenGui() or CoreGui end)
if not gui.Parent then
    gui.Parent = LocalPlayer:WaitForChild("PlayerGui")
end

local CENTER = UDim2.new(0.5, 0, 0.5, 0)
local MIDDLE = Vector2.new(0.5, 0.5)
local BAR = 48

-- The picture has wide empty margins, so only the part with the lettering is shown.
local LOGO_FROM, LOGO_SIZE = Vector2.new(60, 44), Vector2.new(378, 144)
local logos = {}
local function addLogo(parent, height, position, anchor)
    local image = new("ImageLabel", parent, {
        Size = UDim2.new(0, math.round(height * LOGO_SIZE.X / LOGO_SIZE.Y), 0, height), Position = position, AnchorPoint = anchor,
        -- The lettering is white, so a light theme needs something dark behind it.
        BackgroundTransparency = C.isLight and 0 or 1, BackgroundColor3 = Color3.fromRGB(36, 36, 37),
        ImageRectOffset = LOGO_FROM, ImageRectSize = LOGO_SIZE,
    })
    table.insert(logos, image)
    return image
end

-- Shown while the catalogue downloads for the first time.
local splash = new("Frame", gui, {
    Size = UDim2.new(0, 300, 0, 176), Position = CENTER, AnchorPoint = MIDDLE, BackgroundColor3 = C.back,
})
local splashLogo = addLogo(splash, 60, UDim2.new(0.5, 0, 0, 24), Vector2.new(0.5, 0))
-- Stands in until the logo arrives, or when it can't.
local splashName = label(splashLogo, {
    Text = "Plugin Store", Font = SEMI, TextSize = 24, TextXAlignment = MIDDLE_X, Size = UDim2.new(1, 0, 1, 0),
    TextColor3 = C.isLight and C.onAccent or C.text,
})
splashLogo:GetPropertyChangedSignal("Image"):Connect(function() splashName.Visible = false end)
local splashStatus = label(splash, {
    Text = "Loading the catalogue...", TextXAlignment = MIDDLE_X, TextColor3 = C.muted,
    Size = UDim2.new(1, -20, 0, 20), Position = UDim2.new(0, 10, 0, 98),
})
local splashBar = new("Frame", splash, {
    Size = UDim2.new(1, -60, 0, 4), Position = UDim2.new(0, 30, 0, 142), BackgroundColor3 = C.button,
})
local splashFill = new("Frame", splashBar, { Size = UDim2.new(0, 0, 1, 0), BackgroundColor3 = C.accent })
local splashRetry = button(splash, {
    Text = "Try again", Font = SEMI, Size = UDim2.new(0.5, -18, 0, 32), Position = UDim2.new(0, 14, 0, 130), Visible = false,
}, C.accent, C.accentHover, C.onAccent)
local splashClose = button(splash, {
    Text = "Close", Size = UDim2.new(0.5, -18, 0, 32), Position = UDim2.new(0.5, 4, 0, 130), Visible = false,
}, C.button, C.buttonHover, C.buttonText)

local window = new("Frame", gui, {
    Size = UDim2.new(0.94, 0, 0.88, 0), Position = CENTER, AnchorPoint = MIDDLE, BackgroundColor3 = C.back,
    ClipsDescendants = true, Visible = false, Active = true,
})
new("UISizeConstraint", window, { MaxSize = Vector2.new(720, 460) })

-- The window fades while it rises or sinks a few pixels. It only sits in the fading group during the
-- animation, because Roblox draws a group's text less sharply on low graphics settings. Only the
-- newest call may finish, so quick clicks can't overlap.
local fader = new("CanvasGroup", gui, { Size = UDim2.new(1, 0, 1, 0), BackgroundTransparency = 1, GroupTransparency = 1 })
local FADE_IN = TweenInfo.new(0.18, Enum.EasingStyle.Quad, Enum.EasingDirection.Out)
local FADE_OUT = TweenInfo.new(0.12, Enum.EasingStyle.Quad, Enum.EasingDirection.In)
local windowTicket, windowHome = 0, CENTER

local function showWindow(open, after)
    windowTicket = windowTicket + 1
    local ticket = windowTicket
    if window.Parent == gui then windowHome = window.Position end
    local lowered = windowHome + UDim2.new(0, 0, 0, 10)

    if window.Parent ~= fader then
        fader.GroupTransparency = open and 1 or 0
        window.Position = open and lowered or windowHome
        window.Parent = fader
    end
    window.Visible = true

    local info = open and FADE_IN or FADE_OUT
    animate(window, info, { Position = open and windowHome or lowered })
    animate(fader, info, { GroupTransparency = open and 0 or 1 })
    task.delay(info.Time, function()
        if windowTicket ~= ticket or not gui.Parent then return end
        window.Visible = open
        window.Position = windowHome
        window.Parent = gui
        if after then after() end
    end)
end

-- Drags `target` by `handle`, keeping it reachable. The global input listeners only exist while a
-- drag is in progress. Returns a function telling whether the last press moved.
local function draggable(handle, target, margin)
    local moved, ended
    local dragged = false
    local function stop()
        if moved then moved:Disconnect() end
        if ended then ended:Disconnect() end
        moved, ended = nil, nil
    end
    handle.InputBegan:Connect(function(input)
        local touch = input.UserInputType == Enum.UserInputType.Touch
        if not touch and input.UserInputType ~= Enum.UserInputType.MouseButton1 then return end
        stop()
        dragged = false
        local startInput, startPos = input.Position, target.Position
        local corner, size, screen = target.AbsolutePosition - gui.AbsolutePosition, target.AbsoluteSize, gui.AbsoluteSize
        moved = UserInputService.InputChanged:Connect(function(change)
            if touch and change ~= input then return end
            if not touch and change.UserInputType ~= Enum.UserInputType.MouseMovement then return end
            local delta = change.Position - startInput
            if not dragged and math.abs(delta.X) + math.abs(delta.Y) < 6 then return end
            dragged = true
            local x = math.clamp(corner.X + delta.X, margin - size.X, math.max(margin - size.X, screen.X - margin))
            local y = math.clamp(corner.Y + delta.Y, 0, math.max(0, screen.Y - margin))
            target.Position = UDim2.new(
                startPos.X.Scale, startPos.X.Offset + x - corner.X,
                startPos.Y.Scale, startPos.Y.Offset + y - corner.Y
            )
        end)
        ended = UserInputService.InputEnded:Connect(function(finished)
            if finished == input or (not touch and finished.UserInputType == Enum.UserInputType.MouseButton1) then
                stop()
            end
        end)
    end)
    handle.Destroying:Connect(stop)
    return function() return dragged end
end

local top = new("Frame", window, { Size = UDim2.new(1, 0, 0, BAR), BackgroundColor3 = C.back, Active = true })
draggable(top, window, 60)
local logo = addLogo(top, 34, UDim2.new(0, 12, 0, 7), Vector2.new(0, 0))
local titleX = 12 + logo.Size.X.Offset + 12
label(top, { Text = "Plugin Store", Font = SEMI, TextSize = 19, Size = UDim2.new(0, 110, 0, 20), Position = UDim2.new(0, titleX, 0, 6) })
local countLabel = label(top, {
    Text = "", TextSize = 14, TextColor3 = C.muted, Size = UDim2.new(0, 130, 0, 16), Position = UDim2.new(0, titleX, 0, 25),
})
applyImage(SITE .. "/assets/Logo_Small.png", logos)

local function topButton(text, offset)
    return button(top, {
        Text = text, TextSize = 24, Size = UDim2.new(0, 44, 1, 0), Position = UDim2.new(1, offset, 0, 0), ZIndex = 2,
    }, C.back, C.button, C.muted)
end
local closeBtn = topButton("×", -44)
local minimizeBtn = topButton("–", -88)

local openBtn = button(gui, {
    Text = "Plugin Store", Size = UDim2.new(0, 96, 0, 30), Position = UDim2.new(1, -106, 0, 10), Visible = false,
}, C.panel, C.button, C.text)
local openBtnDragged = draggable(openBtn, openBtn, 40)

-- What just happened, along the bottom edge.
local notice = new("TextLabel", window, {
    Visible = false, ZIndex = 5, BackgroundColor3 = C.button, TextColor3 = C.buttonText, Text = "",
    Font = SEMI, TextSize = 15, TextWrapped = true, Size = UDim2.new(1, 0, 0, 30), Position = UDim2.new(0, 0, 1, 0),
})
local noticeTicket = 0
local function say(text)
    noticeTicket = noticeTicket + 1
    local ticket = noticeTicket
    local height = #text * 7 > window.AbsoluteSize.X - 16 and 44 or 30
    notice.Text = text
    notice.Size = UDim2.new(1, 0, 0, height)
    notice.Visible = true
    animate(notice, SLIDE, { Position = UDim2.new(0, 0, 1, -height) })
    task.delay(math.max(3, #text * 0.06), function()
        if ticket ~= noticeTicket or not gui.Parent then return end
        animate(notice, SLIDE, { Position = UDim2.new(0, 0, 1, 0) })
        task.wait(SLIDE.Time)
        if ticket == noticeTicket then notice.Visible = false end
    end)
end

---------------------------------------------------------------------------------------------------
-- List
---------------------------------------------------------------------------------------------------

-- Side by side when there is room; on a phone the open plugin slides over the list.
local LIST_WIDTH = 286
local wide = true
local listView = new("Frame", window, { BackgroundColor3 = C.panel, Position = UDim2.new(0, 0, 0, BAR) })

local searchBox = new("TextBox", listView, {
    PlaceholderText = "Search plugins or authors", Text = "", ClearTextOnFocus = false,
    Size = UDim2.new(1, -20, 0, 32), Position = UDim2.new(0, 10, 0, 10),
    BackgroundColor3 = C.back, TextColor3 = C.text, PlaceholderColor3 = C.muted,
    Font = REGULAR, TextSize = 17, TextXAlignment = LEFT, ClipsDescendants = true,
})
new("UIPadding", searchBox, { PaddingLeft = UDim.new(0, 10), PaddingRight = UDim.new(0, 10) })

local function tab(text, scale, x, xOffset, width)
    return button(listView, {
        Text = text, TextSize = 15, Size = UDim2.new(scale, width, 0, 26), Position = UDim2.new(x, xOffset, 0, 48),
    }, C.panel, C.button, C.muted)
end
local allTab = tab("All", 0, 0, 10, 40)
local installedTab = tab("Installed", 0, 0, 52, 74)
local sortTab = tab("Newest first", 0, 1, -100, 90)

local list = new("ScrollingFrame", listView, {
    Size = UDim2.new(1, 0, 1, -82), Position = UDim2.new(0, 0, 0, 82), BackgroundTransparency = 1,
    ScrollBarThickness = 6, ScrollBarImageColor3 = C.scroll, CanvasSize = UDim2.new(0, 0, 0, 0),
    ScrollingDirection = Enum.ScrollingDirection.Y,
})

local empty = new("Frame", listView, {
    Size = UDim2.new(1, -24, 0, 90), Position = UDim2.new(0, 12, 0, 96), BackgroundTransparency = 1, Visible = false,
})
local emptyText = label(empty, {
    Text = "", Size = UDim2.new(1, 0, 0, 44), TextWrapped = true, TextXAlignment = MIDDLE_X, TextColor3 = C.muted,
})
local emptyBtn = button(empty, {
    Text = "Show every plugin", Size = UDim2.new(0, 140, 0, 28), Position = UDim2.new(0.5, -70, 0, 52),
}, C.button, C.buttonHover, C.buttonText)

local openDetails, install, remove
local current = nil -- The open plugin.

-- The author's picture, over their initial while it loads or when there is none.
local function addAvatar(parent, size, position)
    local tile = label(parent, {
        Size = UDim2.new(0, size, 0, size), Position = position, BackgroundTransparency = 0, BackgroundColor3 = C.button,
        TextColor3 = C.buttonText, TextXAlignment = MIDDLE_X, Font = SEMI, TextSize = math.floor(size / 2), Text = "",
    })
    local image = new("ImageLabel", tile, { Size = UDim2.new(1, 0, 1, 0), BackgroundTransparency = 1, Visible = false })
    local ticket = 0
    return function(p)
        ticket = ticket + 1
        local mine = ticket
        -- Whole characters, because a name can start with an emoji or an accented letter.
        tile.Text = (p._author:match("^[%z\1-\127\194-\244][\128-\191]*") or "?"):upper()
        image.Visible = false
        if not p._avatar then return end
        local function show()
            loadImage(p._avatar, function(asset)
                if not asset or mine ~= ticket or not gui.Parent then return end
                image.Image = asset
                image.Visible = true
            end)
        end
        if images[p._avatar] ~= nil then
            show()
        else
            -- Rows that only fly past while scrolling are not worth a download.
            task.delay(0.15, function()
                if mine == ticket and gui.Parent then show() end
            end)
        end
    end
end

local ROW = 54
local function makeCard()
    local frame = button(list, { Name = "PluginCard", Visible = false }, C.panel, C.rowHover, C.text)
    local card = { frame = frame }
    card.setAvatar = addAvatar(frame, 36, UDim2.new(0, 10, 0, 9))
    card.title = label(frame, {
        Font = SEMI, TextSize = 17, TextTruncate = Enum.TextTruncate.AtEnd,
        Size = UDim2.new(1, -122, 0, 20), Position = UDim2.new(0, 56, 0, 7),
    })
    card.meta = label(frame, {
        TextSize = 14, TextColor3 = C.muted, TextTruncate = Enum.TextTruncate.AtEnd,
        Size = UDim2.new(1, -122, 0, 16), Position = UDim2.new(0, 56, 0, 28),
    })
    card.get = button(frame, {
        TextSize = 15, Size = UDim2.new(0, 48, 0, 28), Position = UDim2.new(1, -60, 0, 13),
    }, C.button, C.buttonHover, C.buttonText)

    frame.MouseButton1Click:Connect(function() openDetails(card.plugin) end)
    card.get.MouseButton1Click:Connect(function()
        -- Removing or replacing a plugin starts from its details, where it is explained.
        if stateOf(card.plugin) == "none" then install(card.plugin) else openDetails(card.plugin) end
    end)
    return card
end

local function updateCard(card)
    local p = card.plugin
    local state = stateOf(p)
    local rest = wide and current == p and C.button or C.panel
    paint(card.frame, rest, rest == C.button and C.button or C.rowHover, C.text)
    if busy[p.id] then
        card.get.Text = "..."
        paint(card.get, rest, rest, C.muted)
    elseif state == "got" then
        card.get.Text = "Got"
        paint(card.get, rest, rest, C.muted)
    elseif failed[p.id] then
        card.get.Text = "Retry"
        paint(card.get, C.button, C.buttonHover, C.warn)
    elseif state == "other" then
        card.get.Text = "Swap"
        paint(card.get, C.button, C.buttonHover, C.warn)
    else
        card.get.Text = "Get"
        paint(card.get, rest == C.button and C.buttonHover or C.button, C.buttonHover, C.buttonText)
    end
end

-- There are only as many cards as fit on screen. Scrolling hands the ones that leave to the plugins
-- that arrive, so a thousand plugins cost the same as twenty.
local shown, pool = {}, {}

local function layoutList()
    list.CanvasSize = UDim2.new(0, 0, 0, #shown * ROW)
    local needed = math.ceil(list.AbsoluteSize.Y / ROW) + 1
    while #pool < needed do table.insert(pool, makeCard()) end

    local first = math.max(0, math.floor(list.CanvasPosition.Y / ROW))
    local used = {}
    for index = first + 1, math.min(#shown, first + needed) do
        -- The same plugin keeps its card while it stays on screen.
        local slot = (index - 1) % #pool + 1
        local card, p = pool[slot], shown[index]
        used[slot] = true
        if card.plugin ~= p then
            card.plugin = p
            card.title.Text = p._title
            card.meta.Text = p._author
            card.setAvatar(p)
            updateCard(card)
        end
        card.frame.Position = UDim2.new(0, 0, 0, (index - 1) * ROW)
        card.frame.Size = UDim2.new(1, 0, 0, ROW)
        card.frame.Visible = true
    end
    for slot, card in ipairs(pool) do
        if not used[slot] then
            card.frame.Visible = false
            card.plugin = nil
        end
    end
end

list:GetPropertyChangedSignal("CanvasPosition"):Connect(layoutList)
list:GetPropertyChangedSignal("AbsoluteSize"):Connect(layoutList)

local installedOnly, sortIndex = false, 1

local function styleTabs()
    paint(allTab, installedOnly and C.panel or C.button, C.button, installedOnly and C.muted or C.buttonText)
    paint(installedTab, installedOnly and C.button or C.panel, C.button, installedOnly and C.buttonText or C.muted)
    local sort = SORTS[sortIndex]
    sortTab.Text = sortIndex <= 2 and sort .. " first" or "By " .. sort:lower()
end

local function refreshList(keepScroll)
    shown = search(searchBox.Text, installedOnly, SORTS[sortIndex])
    local narrowed = installedOnly or searchBox.Text:find("%S") ~= nil
    countLabel.Text = narrowed and #shown .. " of " .. #all or plural(#all, "plugin")
    empty.Visible = #shown == 0
    list.Visible = #shown > 0
    if #shown == 0 then
        emptyText.Text = searchBox.Text:find("%S") and 'Nothing matches "' .. searchBox.Text .. '".'
            or "You have not installed any plugins yet."
    end
    if not keepScroll then list.CanvasPosition = Vector2.new(0, 0) end
    layoutList()
end

---------------------------------------------------------------------------------------------------
-- Details
---------------------------------------------------------------------------------------------------

local details = new("Frame", window, { BackgroundColor3 = C.back, ZIndex = 2, Visible = false, Active = true })
local setAvatar = addAvatar(details, 48, UDim2.new(0, 16, 0, 12))
local dTitle = label(details, {
    Font = SEMI, TextSize = 24, TextTruncate = Enum.TextTruncate.AtEnd,
    Size = UDim2.new(1, -92, 0, 28), Position = UDim2.new(0, 76, 0, 11),
})
local dMeta = label(details, {
    TextSize = 15, TextColor3 = C.muted, TextTruncate = Enum.TextTruncate.AtEnd,
    Size = UDim2.new(1, -92, 0, 18), Position = UDim2.new(0, 76, 0, 40),
})
local backBtn = button(details, { Text = "Back", Size = UDim2.new(0, 60, 0, 34) }, C.button, C.buttonHover, C.buttonText)
local mainBtn = button(details, { Text = "Install", Font = SEMI, TextSize = 17, Size = UDim2.new(0, 120, 0, 34) }, C.accent, C.accentHover, C.onAccent)
local copyBtn = button(details, { Text = "Copy link", Size = UDim2.new(0, 84, 0, 34) }, C.button, C.buttonHover, C.buttonText)
local dScroll = new("ScrollingFrame", details, {
    Size = UDim2.new(1, -20, 1, -122), Position = UDim2.new(0, 16, 0, 122), BackgroundTransparency = 1,
    CanvasSize = UDim2.new(0, 0, 0, 0), AutomaticCanvasSize = Enum.AutomaticSize.Y,
    ScrollBarThickness = 6, ScrollBarImageColor3 = C.scroll, ScrollingDirection = Enum.ScrollingDirection.Y,
})

local detailsTicket = 0
local BODY = -BAR

local function layoutPanes()
    wide = window.AbsoluteSize.X >= 560
    listView.Size = wide and UDim2.new(0, LIST_WIDTH, 1, BODY) or UDim2.new(1, 0, 1, BODY)
    details.Size = wide and UDim2.new(1, -LIST_WIDTH, 1, BODY) or UDim2.new(1, 0, 1, BODY)
    details.Position = UDim2.new(0, wide and LIST_WIDTH or 0, 0, BAR)
    details.Visible = wide or current ~= nil
    listView.Visible = wide or current == nil
    backBtn.Visible = not wide
    local x = 16
    for _, object in ipairs({ backBtn, mainBtn, copyBtn }) do
        if object ~= backBtn or not wide then
            object.Position = UDim2.new(0, x, 0, 74)
            x = x + object.Size.X.Offset + 8
        end
    end
end
window:GetPropertyChangedSignal("AbsoluteSize"):Connect(layoutPanes)
layoutPanes()

local function updateDetails()
    if not current then return end
    local state = stateOf(current)
    if busy[current.id] then
        mainBtn.Text = "Installing..."
        paint(mainBtn, C.panel, C.panel, C.muted)
    elseif state == "got" then
        mainBtn.Text = delfile and "Remove" or "Installed"
        paint(mainBtn, delfile and C.button or C.panel, delfile and C.buttonHover or C.panel, delfile and C.buttonText or C.muted)
    else
        mainBtn.Text = failed[current.id] and "Try again" or state == "other" and "Replace" or "Install"
        paint(mainBtn, C.accent, C.accentHover, C.onAccent)
    end
end

local function refreshStates()
    disk = {}
    for _, card in ipairs(pool) do
        if card.plugin then updateCard(card) end
    end
    updateDetails()
end

local function flow(parent, order, props)
    local object = label(parent, {
        LayoutOrder = order, Size = UDim2.new(1, -10, 0, 0), AutomaticSize = Enum.AutomaticSize.Y,
        TextWrapped = true, RichText = true,
    })
    for key, value in pairs(props) do object[key] = value end
    return object
end

local function panel(order)
    local frame = new("Frame", dScroll, {
        LayoutOrder = order, Size = UDim2.new(1, -10, 0, 0), AutomaticSize = Enum.AutomaticSize.Y, BackgroundColor3 = C.panel,
    })
    new("UIListLayout", frame, { Padding = UDim.new(0, 4), SortOrder = Enum.SortOrder.LayoutOrder })
    new("UIPadding", frame, {
        PaddingTop = UDim.new(0, 10), PaddingBottom = UDim.new(0, 10),
        PaddingLeft = UDim.new(0, 12), PaddingRight = UDim.new(0, 0),
    })
    return frame
end

local function picture(parent, order, url)
    local image = new("ImageLabel", parent, {
        LayoutOrder = order, Size = UDim2.new(1, -10, 0, 170), BackgroundColor3 = C.panel, ScaleType = Enum.ScaleType.Fit,
    })
    -- Many old links have expired, and animated pictures are not supported.
    applyImage(url, { image }, function() image:Destroy() end)
end

local function showCommands(p, ticket)
    local file = p._files[1]
    if (file.size or 0) > COMMAND_SCAN_LIMIT then return end
    task.spawn(function()
        local code = fetchPluginFile(file)
        if not code or ticket ~= detailsTicket or not gui.Parent then return end
        local found = findCommands(code)
        if #found == 0 then return end
        local lines = {}
        for i = 1, math.min(#found, 80) do
            local command = found[i]
            local about = command.about ~= "" and "\n" .. MUTED_TAG .. escape(command.about) .. "</font>" or ""
            table.insert(lines, "<b>" .. escape(command.usage) .. "</b>" .. about)
        end
        if #found > #lines then table.insert(lines, "and " .. #found - #lines .. " more") end
        local box = panel(20)
        flow(box, 1, { Text = plural(#found, "command"), TextSize = 14, TextColor3 = C.muted })
        flow(box, 2, { Text = table.concat(lines, "\n") })
    end)
end

function openDetails(p)
    if not p then return end
    current = p
    detailsTicket = detailsTicket + 1
    local ticket = detailsTicket
    refreshStates()
    dScroll:ClearAllChildren()
    new("UIListLayout", dScroll, { Padding = UDim.new(0, 12), SortOrder = Enum.SortOrder.LayoutOrder })
    dScroll.CanvasPosition = Vector2.new(0, 0)
    setAvatar(p)
    dTitle.Text = p._title
    dMeta.Text = p._author .. "  •  " .. p._date .. "  •  " .. formatBytes(p._bytes)

    if stateOf(p) == "other" then
        flow(dScroll, 1, { TextColor3 = C.warn, Text = "You already have a different plugin saved as "
            .. escape(p._files[1].name) .. ". Installing this one replaces it." })
    end
    if type(p.loadstring_urls) == "table" and #p.loadstring_urls > 0 then
        flow(dScroll, 2, { TextColor3 = C.warn,
            Text = "Loads code from another address, which can change after it was posted." })
    end
    local about = markdown(p.description)
    flow(dScroll, 10, { Text = about ~= "" and about or "The author posted this without a description." })
    showCommands(p, ticket)

    local order = 30
    for _, f in ipairs(p.files or {}) do
        local ext = f.filename:lower():match("%.(%w+)$")
        if ext == "png" or ext == "jpg" or ext == "jpeg" then
            picture(dScroll, order, f.url:find("^https?://") and f.url or SITE .. "/" .. f.url)
            order = order + 1
        end
    end
    for _, em in ipairs(p.embeds or {}) do
        local text = {}
        if em.title then table.insert(text, "<b>" .. escape(em.title) .. "</b>") end
        if em.description then table.insert(text, markdown(em.description)) end
        local url = (em.image and em.image.url) or (em.thumbnail and em.thumbnail.url)
        local box = #text > 0 and panel(order) or dScroll
        if #text > 0 then flow(box, 1, { Text = table.concat(text, "\n"), TextSize = 15 }) end
        if type(url) == "string" and url ~= "" then picture(box, order, url) end
        order = order + 1
    end

    if wide then return end
    details.Visible = true
    details.Position = UDim2.new(1, 0, 0, BAR)
    animate(details, SLIDE, { Position = UDim2.new(0, 0, 0, BAR) })
    -- Hidden once covered, so nothing underneath can be pressed.
    task.delay(SLIDE.Time, function()
        if ticket == detailsTicket and current and not wide then listView.Visible = false end
    end)
end

local function closeDetails()
    if not current or wide then return end
    current = nil
    detailsTicket = detailsTicket + 1
    local ticket = detailsTicket
    listView.Visible = true
    if installedOnly then refreshList(true) end
    animate(details, SLIDE, { Position = UDim2.new(1, 0, 0, BAR) })
    task.delay(SLIDE.Time, function()
        if ticket == detailsTicket and not wide then details.Visible = false end
    end)
end

---------------------------------------------------------------------------------------------------
-- Installing
---------------------------------------------------------------------------------------------------

-- The store can be used before Infinite Yield finishes loading, so wait for it here. A plugin added
-- halfway through would be loaded a second time when Infinite Yield reads its list.
local function waitForInfiniteYield()
    local deadline = os.clock() + IY_WAIT
    while (iyLoading or not iyAdd()) and os.clock() < deadline do
        -- Running, but out of reach: this executor gives every script its own globals.
        if not iyLoading and (IY_LOADED or genv.IY_LOADED) and not iyAdd() then break end
        task.wait(0.1)
    end
    return iyAdd()
end

local function register(p, files)
    local add = waitForInfiniteYield()
    if not add then
        say("Saved. In Infinite Yield, run: addplugin " .. files[1].name)
        return
    end
    local broken
    for _, file in ipairs(files) do
        -- Taken out first: Infinite Yield refuses a name it already lists, which would keep the old code.
        local drop = iyDelete()
        local listed = iyPlugins()
        if drop and (not listed or table.find(listed, file.name)) then pcall(drop, file.name) end
        local ok = pcall(add, file.name)
        listed = iyPlugins()
        if not ok or (listed and not table.find(listed, file.name)) then broken = file.name end
    end
    if broken then
        say("Saved, but Infinite Yield could not load " .. broken .. ". The plugin may be outdated.")
    else
        say(p._title .. " is installed and ready to use.")
    end
end

function install(p)
    if not p or busy[p.id] then return end
    if not writefile then
        say("Your executor cannot save files, so plugins can't be installed.")
        return
    end
    busy[p.id], failed[p.id] = true, nil
    refreshStates()
    task.spawn(function()
        -- Everything is downloaded before anything is written, so a failure leaves no half install.
        local bodies, problem = {}, nil
        for i, file in ipairs(p._files) do
            bodies[i], problem = fetchPluginFile(file)
            if not bodies[i] then break end
        end
        if #bodies == #p._files then
            problem = nil
            for i, file in ipairs(p._files) do
                local ok, err = pcall(writefile, file.name, bodies[i])
                if not ok then
                    problem = tostring(err)
                    break
                end
                owners[file.name:lower()] = p.id
            end
            writeJson(OWNERS_FILE, owners)
        end

        busy[p.id] = nil
        failed[p.id] = problem and true or nil
        if gui.Parent then refreshStates() end
        if problem then
            warn("[Plugin Store] " .. p._title .. ": " .. problem)
            say("Could not install " .. p._title .. ". Check your connection and try again.")
        else
            register(p, p._files)
        end
    end)
end

function remove(p)
    if not p or not delfile or busy[p.id] then return end
    local drop = iyDelete()
    local kept = false
    for _, file in ipairs(p._files) do
        if drop then pcall(drop, file.name) end
        pcall(delfile, file.name)
        disk[file.name] = nil
        if onDisk(file.name) then
            kept = true
        else
            owners[file.name:lower()] = nil
        end
    end
    writeJson(OWNERS_FILE, owners)
    refreshStates()
    if installedOnly and (wide or not current) then refreshList(true) end
    if kept then
        say("Your executor did not delete " .. p._title .. ".")
    elseif drop then
        say(p._title .. " was removed.")
    else
        say(p._title .. " was deleted. Its commands stay until you rejoin.")
    end
end

---------------------------------------------------------------------------------------------------
-- Controls
---------------------------------------------------------------------------------------------------

local function close()
    showWindow(false, function() gui:Destroy() end)
end

closeBtn.MouseButton1Click:Connect(close)
splashClose.MouseButton1Click:Connect(function() gui:Destroy() end)

minimizeBtn.MouseButton1Click:Connect(function()
    showWindow(false, function() openBtn.Visible = true end)
end)
openBtn.MouseButton1Click:Connect(function()
    if openBtnDragged() then return end
    openBtn.Visible = false
    refreshStates() -- Files may have changed while the store was away.
    showWindow(true)
end)

backBtn.MouseButton1Click:Connect(closeDetails)
mainBtn.MouseButton1Click:Connect(function()
    if not current or busy[current.id] then return end
    if stateOf(current) == "got" then remove(current) else install(current) end
end)
copyBtn.MouseButton1Click:Connect(function()
    if not current then return end
    local url = SITE .. "/#" .. current.id
    local put = setclipboard or toclipboard
    if put and pcall(put, url) then
        say("Link copied.")
    else
        say(url)
    end
end)

allTab.MouseButton1Click:Connect(function()
    installedOnly = false
    styleTabs()
    refreshList()
end)
installedTab.MouseButton1Click:Connect(function()
    installedOnly = true
    disk = {}
    styleTabs()
    refreshList()
end)
sortTab.MouseButton1Click:Connect(function()
    sortIndex = sortIndex % #SORTS + 1
    styleTabs()
    refreshList()
end)
emptyBtn.MouseButton1Click:Connect(function()
    installedOnly = false
    searchBox.Text = ""
    styleTabs()
    refreshList()
end)

local searchTicket = 0
searchBox:GetPropertyChangedSignal("Text"):Connect(function()
    searchTicket = searchTicket + 1
    local ticket = searchTicket
    task.delay(0.08, function()
        if ticket == searchTicket and gui.Parent then refreshList() end
    end)
end)

---------------------------------------------------------------------------------------------------
-- Start
---------------------------------------------------------------------------------------------------

local function openStore()
    splash:Destroy()
    styleTabs()
    refreshList()
    if wide then openDetails(shown[1]) end
    showWindow(true)
end

-- Swaps in a newer catalogue without moving what the user is looking at.
local function updateStore(raw)
    local known, before = {}, #all
    for _, p in ipairs(all) do known[p.id] = true end
    if not setCatalogue(raw) then return false end
    local added = 0
    for _, p in ipairs(all) do
        if not known[p.id] then added = added + 1 end
        if current and current.id == p.id then current = p end
    end
    refreshList(true)
    updateDetails()
    if before > 0 and added > 0 then say(plural(added, "new plugin") .. " since your last visit.") end
    return true
end

-- Opens instantly from the saved catalogue when there is one, then refreshes it.
local function start()
    local cached
    pcall(function()
        if isfile(CACHE_FILE) then cached = readfile(CACHE_FILE) end
    end)
    local opened = cached ~= nil and setCatalogue(cached)
    if opened then openStore() end

    while gui.Parent do
        if not opened then
            splashStatus.Text = "Loading the catalogue..."
            splashBar.Visible, splashRetry.Visible, splashClose.Visible = true, false, false
            splashFill.Size = UDim2.new(0, 0, 1, 0)
            TweenService:Create(splashFill, TweenInfo.new(5, Enum.EasingStyle.Quad, Enum.EasingDirection.Out), { Size = UDim2.new(0.9, 0, 1, 0) }):Play()
        end

        local raw = fetch(SITE .. "/data/plugins.json")
        if not gui.Parent or (opened and raw == cached) then return end
        local ok
        if opened then
            ok = raw ~= nil and updateStore(raw)
            if not ok then say("Could not check for new plugins. Showing the saved list.") end
        else
            ok = raw ~= nil and setCatalogue(raw)
            if ok then openStore() end
        end
        if ok and writefile then pcall(writefile, CACHE_FILE, raw) end
        if ok or opened then return end

        splashStatus.Text = "The catalogue could not be loaded."
        splashBar.Visible, splashRetry.Visible, splashClose.Visible = false, true, true
        splashRetry.MouseButton1Click:Wait()
    end
end

task.spawn(start)
