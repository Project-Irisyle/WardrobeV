-- WardrobeV: Clothing Inspector
-- Lists every drawable and tattoo this resource streams and puts them on your ped.
-- Open with /clothinspector. Arrows: move / change texture. Enter: apply. Backspace: back / close.
-- Uses FiveM's collection-based natives, so indexes stay correct whatever else is installed.

local data = InspectorData or { resource = GetCurrentResourceName(), clothes = {}, tattoos = {} }

local MALE, FEMALE = `mp_m_freemode_01`, `mp_f_freemode_01`
local COMPONENT_NAMES = { [0] = 'Head', 'Mask', 'Hair', 'Torso', 'Legs', 'Bag', 'Shoes', 'Accessory', 'Undershirt', 'Armour', 'Decal', 'Top' }
local PROP_NAMES = { [0] = 'Hat', 'Glasses', 'Ears', 'Mouth', 'L Hand', 'R Hand', 'Watch', 'Bracelet', 'Hip', 'L Foot', 'R Foot', 'PH L Hand', 'PH R Hand' }

local open, screen, cursor, scroll = false, 'main', 1, 0
local texture = {} -- selected texture per row key
local notice, noticeUntil = nil, 0
local VISIBLE = 14

local function notify(msg)
    notice, noticeUntil = msg, GetGameTimer() + 3000
end

local function pedGender()
    local model = GetEntityModel(PlayerPedId())
    if model == MALE then return 'male' end
    if model == FEMALE then return 'female' end
    return nil
end

local function setFreemode(gender)
    local model = gender == 'female' and FEMALE or MALE
    RequestModel(model)
    local timeout = GetGameTimer() + 5000
    while not HasModelLoaded(model) and GetGameTimer() < timeout do Wait(0) end
    if not HasModelLoaded(model) then return notify('Could not load ' .. gender .. ' ped') end
    SetPlayerModel(PlayerId(), model)
    SetModelAsNoLongerNeeded(model)
    SetPedDefaultComponentVariation(PlayerPedId())
    notify('Switched to ' .. gender .. ' freemode ped')
end

local function rowsFor(list)
    local g, rows = pedGender(), {}
    for _, entry in ipairs(list) do
        if entry.gender == g then rows[#rows + 1] = entry end
    end
    return rows
end

local function clothLabel(c)
    local slot = c.prop and (PROP_NAMES[c.slot] or ('Prop ' .. c.slot)) or (COMPONENT_NAMES[c.slot] or ('Comp ' .. c.slot))
    local key = c.collection .. ':' .. tostring(c.prop) .. ':' .. c.slot .. ':' .. c.index
    local tex = texture[key] or 0
    return ('%s  %s  #%03d   tex %d/%d'):format(slot, c.name, c.index, tex + 1, math.max(c.textures, 1)), key
end

local function applyCloth(c, key)
    local ped, tex = PlayerPedId(), texture[key] or 0
    if c.prop then
        SetPedCollectionPropIndex(ped, c.slot, c.collection, c.index, tex, true)
    else
        if not IsPedCollectionComponentVariationValid(ped, c.slot, c.collection, c.index, tex) then
            return notify('Not valid on this ped (is the resource streaming?)')
        end
        SetPedCollectionComponentVariation(ped, c.slot, c.collection, c.index, tex, 0)
    end
    notify(('Applied %s (texture %d)'):format(c.name, tex + 1))
end

local function menuRows()
    if screen == 'main' then
        local g = pedGender()
        return {
            { label = ('Clothing (%d for this ped)'):format(#rowsFor(data.clothes)), go = 'clothes' },
            { label = ('Tattoos (%d for this ped)'):format(#rowsFor(data.tattoos)), go = 'tattoos' },
            { label = 'Switch to male freemode ped' .. (g == 'male' and '  (current)' or ''), action = function() setFreemode('male') end },
            { label = 'Switch to female freemode ped' .. (g == 'female' and '  (current)' or ''), action = function() setFreemode('female') end },
            { label = 'Reset clothes', action = function() SetPedDefaultComponentVariation(PlayerPedId()); ClearAllPedProps(PlayerPedId()) end },
            { label = 'Remove all tattoos', action = function() ClearPedDecorations(PlayerPedId()) end },
        }
    elseif screen == 'clothes' then
        local rows = {}
        for _, c in ipairs(rowsFor(data.clothes)) do
            local label, key = clothLabel(c)
            rows[#rows + 1] = {
                label = label,
                action = function() applyCloth(c, key) end,
                cycle = function(dir)
                    local n = math.max(c.textures, 1)
                    texture[key] = ((texture[key] or 0) + dir) % n
                    applyCloth(c, key)
                end,
            }
        end
        return rows
    else
        local rows = {}
        for _, t in ipairs(rowsFor(data.tattoos)) do
            rows[#rows + 1] = {
                label = ('%s  (%s)'):format(t.name, t.zone:gsub('ZONE_', ''):lower()),
                action = function()
                    AddPedDecorationFromHashes(PlayerPedId(), GetHashKey(t.collection), GetHashKey(t.preset))
                    notify('Applied tattoo ' .. t.name)
                end,
            }
        end
        return rows
    end
end

local function text(str, x, y, scale, r, g, b)
    SetTextFont(4)
    SetTextScale(scale, scale)
    SetTextColour(r or 255, g or 255, b or 255, 255)
    SetTextOutline()
    BeginTextCommandDisplayText('STRING')
    AddTextComponentSubstringPlayerName(str)
    EndTextCommandDisplayText(x, y)
end

local function draw(rows)
    local x, y, w, rowH = 0.02, 0.18, 0.30, 0.028
    local title = screen == 'main' and 'Clothing Inspector' or (screen == 'clothes' and 'Clothing' or 'Tattoos')
    DrawRect(x + w / 2, y - rowH, w, rowH * 1.6, 20, 20, 24, 230)
    text(title .. '  -  ' .. data.resource, x + 0.006, y - rowH - 0.016, 0.42)
    if pedGender() == nil then
        text('Switch to a freemode ped to see its clothes', x + 0.006, y + 0.002, 0.32, 250, 200, 90)
        y = y + rowH
    end
    if #rows == 0 then
        DrawRect(x + w / 2, y + rowH / 2, w, rowH, 0, 0, 0, 180)
        text('Nothing here for this ped', x + 0.006, y + 0.002, 0.32, 160, 160, 160)
    end
    for i = 1 + scroll, math.min(#rows, scroll + VISIBLE) do
        local ry = y + (i - 1 - scroll) * rowH
        local sel = i == cursor
        DrawRect(x + w / 2, ry + rowH / 2, w, rowH, sel and 59 or 0, sel and 130 or 0, sel and 246 or 0, sel and 220 or 170)
        text(rows[i].label, x + 0.006, ry + 0.002, 0.32)
    end
    local footer = y + math.min(#rows, VISIBLE) * rowH + 0.004
    text('Arrows move/texture  Enter apply  Backspace back', x, footer, 0.28, 170, 170, 170)
    if notice and GetGameTimer() < noticeUntil then text(notice, x, footer + 0.022, 0.3, 120, 220, 160) end
end

RegisterCommand('clothinspector', function()
    open = not open
    screen, cursor, scroll = 'main', 1, 0
end, false)

CreateThread(function()
    while true do
        if not open then
            Wait(250)
        else
            Wait(0)
            for _, c in ipairs({ 172, 173, 174, 175, 177, 191, 194, 199, 200, 201, 202 }) do DisableControlAction(0, c, true) end
            local rows = menuRows()
            if cursor > #rows then cursor = math.max(#rows, 1) end

            if IsDisabledControlJustPressed(0, 172) then cursor = cursor > 1 and cursor - 1 or #rows end
            if IsDisabledControlJustPressed(0, 173) then cursor = cursor < #rows and cursor + 1 or 1 end
            if cursor <= scroll then scroll = cursor - 1 end
            if cursor > scroll + VISIBLE then scroll = cursor - VISIBLE end

            local row = rows[cursor]
            if row and row.cycle and IsDisabledControlJustPressed(0, 174) then row.cycle(-1) end
            if row and row.cycle and IsDisabledControlJustPressed(0, 175) then row.cycle(1) end
            if row and (IsDisabledControlJustPressed(0, 201) or IsDisabledControlJustPressed(0, 191)) then
                if row.go then screen, cursor, scroll = row.go, 1, 0 elseif row.action then row.action() end
            end
            if IsDisabledControlJustPressed(0, 202) or IsDisabledControlJustPressed(0, 177) or IsDisabledControlJustPressed(0, 194) then
                if screen == 'main' then open = false else screen, cursor, scroll = 'main', 1, 0 end
            end
            draw(rows)
        end
    end
end)
