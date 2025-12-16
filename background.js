browser.runtime.onMessage.addListener(async (message) => {
    if (message.action === "save_template") {
        await saveTemplate(message.name);
    } else if (message.action === "load_template") {
        await loadTemplate(message.name);
    }
});

async function saveTemplate(templateName) {
    console.log(`[Save] Starting save for template: ${templateName}`);

    // Check if Tab Groups API is enabled/available
    const isGroupsApiAvailable = (typeof browser.tabGroups !== "undefined");
    console.log(`[Save] Tab Groups API available: ${isGroupsApiAvailable}`);

    const tabs = await browser.tabs.query({ currentWindow: true });

    // We need to map group IDs to their metadata (title, color)
    const groups = new Map();
    const capturedTabs = [];

    for (const tab of tabs) {
        let groupInfo = null;

        // Debugging: Log tab group ID
        // console.log(`[Save] Processing Tab ${tab.id}: groupId=${tab.groupId}`);

        // Save Group Data if the tab belongs to one
        if (isGroupsApiAvailable && tab.groupId !== -1 && tab.groupId !== undefined) {
            try {
                // Fetch full group metadata
                const group = await browser.tabGroups.get(tab.groupId);
                if (!groups.has(tab.groupId)) {
                    console.log(`[Save] Found Group ${tab.groupId}: ${group.title}`);
                    groups.set(tab.groupId, {
                        title: group.title,
                        color: group.color,
                        collapsed: group.collapsed
                    });
                }
                groupInfo = tab.groupId; // Store the ID temporarily to link locally
            } catch (e) {
                console.error("[Save] Group API error or tab ungrouped", e);
            }
        }

        // Save Container Data
        let containerName = "firefox-default";
        let containerIcon = "";
        let containerColor = "";

        if (tab.cookieStoreId !== "firefox-default" && tab.cookieStoreId !== "firefox-private") {
            const identity = await browser.contextualIdentities.get(tab.cookieStoreId);
            if (identity) {
                containerName = identity.name;
                containerIcon = identity.icon;
                containerColor = identity.color;
            }
        }

        capturedTabs.push({
            url: tab.url,
            pinned: tab.pinned,
            tempGroupId: groupInfo, // Use this to regroup on restore
            container: {
                name: containerName,
                icon: containerIcon,
                color: containerColor
            }
        });
    }

    console.log(`[Save] Total tabs: ${capturedTabs.length}, Total groups: ${groups.size}`);

    // Convert Map to array for JSON storage
    const templateData = {
        tabs: capturedTabs,
        groups: Array.from(groups.entries())
    };

    // Save to local storage
    const store = await browser.storage.local.get("templates");
    const templates = store.templates || {};
    templates[templateName] = templateData;
    await browser.storage.local.set({ templates });
    console.log(`[Save] Template saved.`);
}

async function loadTemplate(templateName) {
    console.log(`[Load] Loading template: ${templateName}`);
    const store = await browser.storage.local.get("templates");
    const template = store.templates[templateName];
    if (!template) {
        console.error(`[Load] Template not found: ${templateName}`);
        return;
    }

    const isGroupsApiAvailable = (typeof browser.tabGroups !== "undefined");
    console.log(`[Load] Tab Groups API available: ${isGroupsApiAvailable}`);

    // Create a new window to load the template into (clean slate)
    const newWindow = await browser.windows.create({ focused: true });
    console.log(`[Load] Created new window: ${newWindow.id}`);

    // 1. Resolve Containers (Find existing or create new)
    const containerMap = new Map(); // Maps "ContainerName" -> cookieStoreId

    for (const tabData of template.tabs) {
        const c = tabData.container;
        if (c.name !== "firefox-default" && !containerMap.has(c.name)) {
            // Check if this container already exists in the browser
            const existing = await browser.contextualIdentities.query({ name: c.name });
            if (existing.length > 0) {
                console.log(`[Load] Found existing container "${c.name}" with ID: ${existing[0].cookieStoreId}`);
                containerMap.set(c.name, existing[0].cookieStoreId);
            } else {
                // Create it if it doesn't exist
                const created = await browser.contextualIdentities.create({
                    name: c.name,
                    color: c.color,
                    icon: c.icon
                });
                console.log(`[Load] Created new container "${c.name}" with ID: ${created.cookieStoreId}`);
                containerMap.set(c.name, created.cookieStoreId);
            }
        }
    }
    console.log("[Load] Container resolution complete. Map:", containerMap);

    // 2. Open Tabs
    // We need to track the new Tab IDs to group them later
    const newTabIdsByGroup = new Map(); // Maps tempGroupId -> [newTabId1, newTabId2]

    console.log(`[Load] Restoring ${template.tabs.length} tabs...`);
    for (const tabData of template.tabs) {
        let storeId = "firefox-default";
        if (tabData.container.name !== "firefox-default") {
            storeId = containerMap.get(tabData.container.name);
        }

        // Ensure storeId is valid (fallback to default if map failed)
        if (!storeId) storeId = "firefox-default";

        try {
            console.log(`[Load] Attempting to create tab: URL=${tabData.url}, Container=${storeId}`);
            const newTab = await browser.tabs.create({
                windowId: newWindow.id,
                url: tabData.url,
                cookieStoreId: storeId,
                pinned: tabData.pinned,
                active: false
            });
            console.log(`[Load] Opened tab ${newTab.id}`);

            // If this tab belonged to a group, track it
            if (tabData.tempGroupId !== null && tabData.tempGroupId !== undefined) {
                if (!newTabIdsByGroup.has(tabData.tempGroupId)) {
                    newTabIdsByGroup.set(tabData.tempGroupId, []);
                }
                newTabIdsByGroup.get(tabData.tempGroupId).push(newTab.id);
            }
        } catch (e) {
            console.error(`[Load] Failed to create tab for URL: ${tabData.url}`, e);
        }
    }
    console.log("[Load] Tabs opened. New tab IDs by group:", newTabIdsByGroup);

    // 3. Re-create Groups
    // template.groups is an array of [oldGroupId, metadata]
    if (isGroupsApiAvailable && template.groups) {
        console.log(`[Load] Restoring ${template.groups.length} groups. Entries:`, template.groups);

        for (const [oldGroupId, meta] of template.groups) {
            const tabIds = newTabIdsByGroup.get(oldGroupId);
            console.log(`[Load] Processing Group "${meta.title}" (Old ID: ${oldGroupId}). Found ${tabIds ? tabIds.length : 0} tabs.`);

            if (tabIds && tabIds.length > 0) {
                // Create the group
                try {
                    console.log(`[Load] Grouping tabs: ${tabIds} into new group...`);
                    const newGroupId = await browser.tabs.group({
                        tabIds: tabIds,
                        createProperties: { windowId: newWindow.id } // Ensure we group in the new window
                    });
                    console.log(`[Load] Created new group ID: ${newGroupId}`);

                    // Update group metadata (Title, Color)
                    await browser.tabGroups.update(newGroupId, {
                        title: meta.title,
                        color: meta.color,
                        collapsed: meta.collapsed
                    });
                    console.log(`[Load] Updated group metadata for "${meta.title}"`);
                } catch (e) {
                    console.error(`[Load] Failed to recreate group "${meta.title}"`, e);
                }
            } else {
                console.warn(`[Load] No tabs found for group ${oldGroupId}, skipping.`);
            }
        }
    } else {
        console.warn("[Load] Skipping group restoration (API unavailable or no groups data). Groups data:", template.groups);
    }

    // Cleanup: Remove the initial blank tab Firefox creates in a new window
    const windowTabs = await browser.tabs.query({ windowId: newWindow.id });
    if (windowTabs[0].url === "about:newtab" && windowTabs.length > 1) {
        browser.tabs.remove(windowTabs[0].id);
        console.log("[Load] Removed initial blank tab.");
    }
    console.log("[Load] Template load complete.");
}
