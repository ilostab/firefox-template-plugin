document.getElementById('saveBtn').addEventListener('click', async () => {
    const nameInput = document.getElementById('templateName');
    const name = nameInput.value.trim() || 'Untitled Session';

    // UI Feedback: Disable button temporarily
    const btn = document.getElementById('saveBtn');
    const originalText = btn.innerHTML;
    btn.textContent = "Saving...";
    btn.disabled = true;

    // Send message to background script
    await browser.runtime.sendMessage({ action: "save_template", name: name });

    // Clear input and reload
    nameInput.value = '';
    loadTemplates();

    // Reset button
    setTimeout(() => {
        btn.innerHTML = originalText;
        btn.disabled = false;
    }, 500);
});

async function loadTemplates() {
    const data = await browser.storage.local.get("templates");
    const list = document.getElementById('templateList');
    list.innerHTML = '';

    const templates = data.templates || {};
    const names = Object.keys(templates).sort(); // Sort alphabetically

    if (names.length === 0) {
        list.innerHTML = '<div class="empty-state">No saved sessions yet.<br>Open some tabs and click Save!</div>';
        return;
    }

    for (const name of names) {
        const templateData = templates[name];
        const tabCount = templateData.tabs ? templateData.tabs.length : 0;
        // Check groups count safely
        const groupCount = templateData.groups ? templateData.groups.length : 0;

        const card = document.createElement('div');
        card.className = 'template-card';

        // Info Section
        const info = document.createElement('div');
        info.className = 'template-info';

        const title = document.createElement('div');
        title.className = 'template-name';
        title.textContent = name;

        const meta = document.createElement('div');
        meta.className = 'template-meta';
        meta.textContent = `${tabCount} Tabs • ${groupCount} Groups`;

        info.appendChild(title);
        info.appendChild(meta);

        // Actions Section
        const actions = document.createElement('div');
        actions.className = 'template-actions';

        // Load Button
        const loadBtn = document.createElement('button');
        loadBtn.className = 'btn-icon load';
        loadBtn.title = 'Load Session';
        loadBtn.innerHTML = `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M15 3h6v6"></path><path d="M10 14 21 3"></path><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"></path></svg>`;
        loadBtn.onclick = () => browser.runtime.sendMessage({ action: "load_template", name: name });

        // Delete Button
        const deleteBtn = document.createElement('button');
        deleteBtn.className = 'btn-icon delete';
        deleteBtn.title = 'Delete Session';
        deleteBtn.innerHTML = `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="3 6 5 6 21 6"></polyline><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"></path></svg>`;
        deleteBtn.onclick = async (e) => {
            e.stopPropagation(); // Prevent triggering other clicks if any
            if (confirm(`Delete session "${name}"?`)) {
                await deleteTemplate(name);
            }
        };

        actions.appendChild(loadBtn);
        actions.appendChild(deleteBtn);

        card.appendChild(info);
        card.appendChild(actions);
        list.appendChild(card);
    }
}

async function deleteTemplate(name) {
    const store = await browser.storage.local.get("templates");
    if (store.templates && store.templates[name]) {
        delete store.templates[name];
        await browser.storage.local.set({ templates: store.templates });
        loadTemplates();
    }
}

// Initial load
document.addEventListener('DOMContentLoaded', loadTemplates);
