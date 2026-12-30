-- Adds the plugin store to Infinite Yield, so ";iystore" opens it. Run it once.
-- https://iyplugins.pages.dev

if not writefile then
    warn("[Plugin Store] Your executor cannot save files, so plugins can't be installed.")
    return
end

-- Kept from the first release, so running this again updates the plugin instead of adding a second one.
local FILE = "pluginstoreremake.iy"
local SAVE = "IY_FE.iy"
local env = getgenv and getgenv() or _G

writefile(FILE, [[
local Plugin = {
    ["PluginName"] = "Plugin Store",
    ["PluginDescription"] = "Browse and install community plugins in game",
    ["Commands"] = {
        ["iystore"] = {
            ["ListName"] = "iystore / iys / storeiy",
            ["Description"] = "Opens the plugin store",
            ["Aliases"] = {"iys", "storeiy"},
            ["Function"] = function(args, speaker)
                loadstring(game:HttpGet("https://raw.githubusercontent.com/CarlDV/InfiniteYieldPluginStore/refs/heads/main/loader.lua"))()
            end
        }
    }
}

return Plugin
]])

local function findAdd()
    return addPlugin or env.addPlugin or (shared and shared.addPlugin)
end

local function addNow()
    local add = findAdd()
    if not add then
        warn("[Plugin Store] Saved. In Infinite Yield, run: addplugin " .. FILE)
        return
    end
    -- Infinite Yield refuses a file it already lists, which would keep the old version.
    local drop = deletePlugin or env.deletePlugin or (shared and shared.deletePlugin)
    if drop then pcall(drop, FILE) end
    pcall(add, FILE)
end

if findAdd() or IY_LOADED or env.IY_LOADED then
    addNow()
    return
end

-- Infinite Yield loads the plugins listed in its save when it starts. A save that exists but cannot
-- be read is left alone, because overwriting it would lose every setting.
local listed = pcall(function()
    local http = game:GetService("HttpService")
    local save = isfile(SAVE) and http:JSONDecode(readfile(SAVE)) or {}
    save.PluginsTable = save.PluginsTable or {}
    if not table.find(save.PluginsTable, FILE) then
        table.insert(save.PluginsTable, FILE)
        writefile(SAVE, http:JSONEncode(save))
    end
end)
loadstring(game:HttpGet("https://raw.githubusercontent.com/EdgeIY/infiniteyield/master/source"))()
if not listed then addNow() end
