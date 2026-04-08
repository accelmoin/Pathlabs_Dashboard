const elements = {
  loading: document.querySelector("#loading"),
  loadingText: document.querySelector("#loadingText"),
  errorMessage: document.querySelector("#errorMessage"),
  successMessage: document.querySelector("#successMessage"),
  warningMessage: document.querySelector("#warningMessage"),
  infoMessage: document.querySelector("#infoMessage"),
  refreshBtn: document.querySelector("#refreshBtn"),
  liveSyncBadge: document.querySelector("#liveSyncBadge"),
  profileBtn: document.querySelector("#profileBtn"),
  profileDropdown: document.querySelector("#profileDropdown"),
  profileSpreadsheet: document.querySelector("#profileSpreadsheet"),
  profileServiceAccount: document.querySelector("#profileServiceAccount"),
  profileLastUpdated: document.querySelector("#profileLastUpdated"),
  monthFilter: document.querySelector("#monthFilter"),
  includeFutureMonths: document.querySelector("#includeFutureMonths"),
  monthSummary: document.querySelector("#monthSummary"),
  accountSearch: document.querySelector("#accountSearch"),
  accountCheckboxContainer: document.querySelector("#accountCheckboxContainer"),
  selectAllAccounts: document.querySelector("#selectAllAccounts"),
  accountSummary: document.querySelector("#accountSummary"),
  platformFilter: document.querySelector("#platformFilter"),
  platformTags: document.querySelector("#platformTags"),
  platformSummary: document.querySelector("#platformSummary"),
  resourceFilter: document.querySelector("#resourceFilter"),
  resourceOptions: document.querySelector("#resourceOptions"),
  applyBtn: document.querySelector("#applyBtn"),
  resetBtn: document.querySelector("#resetBtn"),
  exportDashboardBtn: document.querySelector("#exportDashboardBtn"),
  viewButtons: [...document.querySelectorAll(".view-btn")],
  overviewView: document.querySelector("#overviewView"),
  billableView: document.querySelector("#billableView"),
  exportButtons: [...document.querySelectorAll(".export-btn")],
  totalHours: document.querySelector("#totalHours"),
  workHours: document.querySelector("#workHours"),
  avgHours: document.querySelector("#avgHours"),
  activeResources: document.querySelector("#activeResources"),
  leaveHours: document.querySelector("#leaveHours"),
  utilization: document.querySelector("#utilization"),
  accountTotalBody: document.querySelector("#accountTotalBody"),
  accountPlatformBody: document.querySelector("#accountPlatformBody"),
  resourceUtilizationBody: document.querySelector("#resourceUtilizationBody"),
  accountResourceBody: document.querySelector("#accountResourceBody"),
  monthlyTrendChart: document.querySelector("#monthlyTrendChart"),
  platformDistributionChart: document.querySelector("#platformDistributionChart"),
  billableResourceUtilizationBody: document.querySelector("#billableResourceUtilizationBody"),
  billableAccountResourceBody: document.querySelector("#billableAccountResourceBody"),
  billableTotalHours: document.querySelector("#billableTotalHours"),
  billableAvgHours: document.querySelector("#billableAvgHours"),
  billableResourceList: document.querySelector("#billableResourceList"),
  nonBillableResourceList: document.querySelector("#nonBillableResourceList"),
  distributionSummary: document.querySelector("#distributionSummary"),
  lastUpdated: document.querySelector("#lastUpdated"),
  dataRowsCount: document.querySelector("#dataRowsCount"),
  filteredRowsCount: document.querySelector("#filteredRowsCount"),
  systemStatus: document.querySelector("#systemStatus")
};

const state = {
  config: null,
  data: null,
  filters: {
    month: "",
    accounts: [],
    platforms: [],
    resource: "",
    includeFutureMonths: false,
    viewType: "overview"
  },
  autoRefreshHandle: null
};

function escapeHtml(value) {
  return `${value ?? ""}`
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function showLoading(text = "Loading dashboard...") {
  elements.loadingText.textContent = text;
  elements.loading.classList.add("active");
}

function hideLoading() {
  elements.loading.classList.remove("active");
}

function hideMessages() {
  [elements.errorMessage, elements.successMessage, elements.warningMessage, elements.infoMessage].forEach((element) => {
    element.classList.remove("active");
    element.textContent = "";
  });
}

function showMessage(type, text) {
  hideMessages();
  const map = {
    error: elements.errorMessage,
    success: elements.successMessage,
    warning: elements.warningMessage,
    info: elements.infoMessage
  };
  const target = map[type];
  if (!target) {
    return;
  }
  target.textContent = text;
  target.classList.add("active");
}

function setStatus(status, text) {
  elements.systemStatus.className = `status-indicator status-${status}`;
  elements.systemStatus.textContent = text;
}

function setLiveSyncState(text, tone = "") {
  elements.liveSyncBadge.textContent = text;
  elements.liveSyncBadge.classList.remove("syncing", "error");
  if (tone) {
    elements.liveSyncBadge.classList.add(tone);
  }
}

function setRefreshButtonState(isBusy) {
  elements.refreshBtn.disabled = isBusy;
  elements.refreshBtn.classList.toggle("is-busy", isBusy);
  elements.refreshBtn.textContent = isBusy ? "Refreshing..." : "Refresh";
}

function formatTimestamp(timestamp) {
  if (!timestamp) {
    return "Never";
  }

  return new Date(timestamp).toLocaleString();
}

async function fetchJson(url, options) {
  const response = await fetch(url, options);
  const payload = await response.json();

  if (!response.ok) {
    throw new Error(payload.error || "Request failed");
  }

  return payload;
}

async function fetchText(url, options) {
  const response = await fetch(url, options);
  const payload = await response.text();

  if (!response.ok) {
    throw new Error(payload || "Request failed");
  }

  return payload;
}

function setupEventListeners() {
  elements.applyBtn.addEventListener("click", applyFilters);
  elements.resetBtn.addEventListener("click", resetFilters);
  elements.exportDashboardBtn.addEventListener("click", exportDashboard);
  elements.refreshBtn.addEventListener("click", refreshLiveData);
  elements.profileBtn.addEventListener("click", (event) => {
    event.stopPropagation();
    elements.profileDropdown.classList.toggle("active");
  });

  document.addEventListener("click", (event) => {
    if (!event.target.closest("#profileDropdown") && !event.target.closest("#profileBtn")) {
      elements.profileDropdown.classList.remove("active");
    }
  });

  elements.platformFilter.addEventListener("change", () => {
    state.filters.platforms = [...elements.platformFilter.selectedOptions]
      .map((option) => option.value)
      .filter(Boolean);
    renderPlatformTags();
  });

  elements.accountSearch.addEventListener("input", () => {
    renderAccountCheckboxes(elements.accountSearch.value);
  });

  elements.includeFutureMonths.addEventListener("change", () => {
    state.filters.includeFutureMonths = elements.includeFutureMonths.checked;
    populateMonthOptions();
  });

  elements.selectAllAccounts.addEventListener("change", () => {
    const shouldSelect = elements.selectAllAccounts.checked;
    state.filters.accounts = shouldSelect ? [...state.config.accounts] : [];
    renderAccountCheckboxes(elements.accountSearch.value);
  });

  elements.viewButtons.forEach((button) => {
    button.addEventListener("click", () => {
      elements.viewButtons.forEach((item) => item.classList.remove("active"));
      button.classList.add("active");
      state.filters.viewType = button.dataset.view;
      renderView();
    });
  });

  elements.exportButtons.forEach((button) => {
    button.addEventListener("click", () => exportCard(button.dataset.card));
  });
}

function populateMonthOptions() {
  elements.monthFilter.innerHTML = '<option value="">All Months</option>';
  const monthOptions = state.filters.includeFutureMonths ? (state.config.allMonths || state.config.months) : state.config.months;
  monthOptions.forEach((month) => {
    const option = document.createElement("option");
    option.value = month;
    option.textContent = month;
    elements.monthFilter.appendChild(option);
  });

  if (state.filters.month && monthOptions.includes(state.filters.month)) {
    elements.monthFilter.value = state.filters.month;
    return;
  }

  state.filters.month = state.config.defaultMonth || "";
  elements.monthFilter.value = state.filters.month;
  elements.monthSummary.textContent = `${monthOptions.length} months available${state.filters.includeFutureMonths ? ", including future months." : "."}`;
}

function populateControls() {
  populateMonthOptions();

  elements.platformFilter.innerHTML = state.config.platforms
    .map((platform) => `<option value="${escapeHtml(platform)}">${escapeHtml(platform)}</option>`)
    .join("");

  elements.resourceOptions.innerHTML = state.config.resources
    .map((resource) => `<option value="${escapeHtml(resource)}"></option>`)
    .join("");

  renderAccountCheckboxes("");
  renderPlatformTags();
  elements.includeFutureMonths.checked = state.filters.includeFutureMonths;

  elements.profileSpreadsheet.textContent = state.config.spreadsheetTitle || "Unknown";
  elements.profileServiceAccount.textContent = state.config.serviceAccountEmail || "Unknown";
  updateFilterSummaries();
}

function renderAccountCheckboxes(searchTerm = "") {
  const query = searchTerm.trim().toLowerCase();
  const accounts = state.config.accounts.filter((account) => !query || account.toLowerCase().includes(query));

  if (!accounts.length) {
    elements.accountCheckboxContainer.innerHTML = '<div class="empty-state compact">No accounts match the search.</div>';
    return;
  }

  elements.accountCheckboxContainer.innerHTML = accounts
    .map(
      (account) => `
        <label class="selector-item">
          <input type="checkbox" value="${escapeHtml(account)}" ${state.filters.accounts.includes(account) ? "checked" : ""}>
          <span>${escapeHtml(account)}</span>
        </label>
      `
    )
    .join("");

  [...elements.accountCheckboxContainer.querySelectorAll('input[type="checkbox"]')].forEach((checkbox) => {
    checkbox.addEventListener("change", () => {
      const account = checkbox.value;
      if (checkbox.checked && !state.filters.accounts.includes(account)) {
        state.filters.accounts.push(account);
      }
      if (!checkbox.checked) {
        state.filters.accounts = state.filters.accounts.filter((item) => item !== account);
      }
      updateSelectAllState();
    });
  });

  updateSelectAllState();
}

function updateSelectAllState() {
  const totalAccounts = state.config.accounts.length;
  const selectedCount = state.filters.accounts.length;
  elements.selectAllAccounts.checked = selectedCount === totalAccounts && totalAccounts > 0;
  elements.selectAllAccounts.indeterminate = selectedCount > 0 && selectedCount < totalAccounts;
  updateFilterSummaries();
}

function renderPlatformTags() {
  if (!state.filters.platforms.length) {
    elements.platformTags.innerHTML = "";
    updateFilterSummaries();
    return;
  }

  elements.platformTags.innerHTML = state.filters.platforms
    .map(
      (platform) => `
        <span class="tag">
          ${escapeHtml(platform)}
          <button type="button" data-platform="${escapeHtml(platform)}">x</button>
        </span>
      `
    )
    .join("");

  [...elements.platformTags.querySelectorAll("button")].forEach((button) => {
    button.addEventListener("click", () => {
      const platform = button.dataset.platform;
      state.filters.platforms = state.filters.platforms.filter((item) => item !== platform);
      [...elements.platformFilter.options].forEach((option) => {
        if (option.value === platform) {
          option.selected = false;
        }
      });
      renderPlatformTags();
    });
  });

  updateFilterSummaries();
}

function updateFilterSummaries() {
  if (elements.accountSummary) {
    const selectedCount = state.filters.accounts.length;
    const totalCount = state.config?.accounts?.length || 0;
    elements.accountSummary.textContent = `${selectedCount} of ${totalCount} accounts included.`;
  }

  if (elements.platformSummary) {
    const platformCount = state.filters.platforms.length;
    elements.platformSummary.textContent = platformCount
      ? `${platformCount} platforms selected.`
      : "Use Ctrl or Cmd to select multiple platforms.";
  }
}

function collectFilters() {
  state.filters.month = elements.monthFilter.value;
  state.filters.resource = elements.resourceFilter.value.trim();
  state.filters.platforms = [...elements.platformFilter.selectedOptions].map((option) => option.value).filter(Boolean);
  state.filters.includeFutureMonths = elements.includeFutureMonths.checked;
}

async function loadConfig(forceRefresh = false, preserveFilters = false) {
  const previousFilters = {
    ...state.filters,
    accounts: [...state.filters.accounts],
    platforms: [...state.filters.platforms]
  };
  const config = await fetchJson(forceRefresh ? "/api/config?forceRefresh=1" : "/api/config");
  state.config = config;

  if (preserveFilters) {
    state.filters.month = previousFilters.month || config.defaultMonth || "";
    state.filters.accounts = previousFilters.accounts.length
      ? previousFilters.accounts.filter((account) => config.accounts.includes(account))
      : [...config.accounts];
    state.filters.platforms = previousFilters.platforms.filter((platform) => config.platforms.includes(platform));
    state.filters.resource = config.resources.includes(previousFilters.resource) ? previousFilters.resource : "";
    state.filters.includeFutureMonths = previousFilters.includeFutureMonths;
    state.filters.viewType = previousFilters.viewType;

    if (!state.filters.accounts.length) {
      state.filters.accounts = [...config.accounts];
    }
  } else {
    state.filters.month = config.defaultMonth || "";
    state.filters.accounts = [...config.accounts];
    state.filters.includeFutureMonths = Boolean(config.includeFutureMonths);
  }

  populateControls();
}

async function loadDashboard(loadingText = "Loading dashboard data...", forceRefresh = false) {
  collectFilters();
  showLoading(loadingText);

  try {
    const data = await fetchJson("/api/dashboard", {
      method: "POST",
      headers: {
        "content-type": "application/json"
      },
      body: JSON.stringify({
        ...state.filters,
        forceRefresh
      })
    });

    state.data = data;
    renderDashboard();
    elements.profileLastUpdated.textContent = formatTimestamp(data.timestamp);
    setStatus(data.hasEmptyData ? "warning" : "healthy", data.hasEmptyData ? "No matching rows" : "Ready");
    setLiveSyncState(forceRefresh ? "Live sync complete" : "Live sync ready");
    if (data.hasEmptyData) {
      showMessage("warning", "No rows matched the current filters.");
    } else {
      hideMessages();
    }
  } catch (error) {
    setStatus("error", "Load failed");
    setLiveSyncState("Sync failed", "error");
    showMessage("error", error.message);
    clearDashboard();
  } finally {
    hideLoading();
  }
}

async function refreshLiveData() {
  setLiveSyncState("Syncing with Google Sheets...", "syncing");
  setRefreshButtonState(true);
  showLoading("Refreshing live Google Sheets data...");
  try {
    await loadConfig(true, true);
    await loadDashboard("Refreshing live Google Sheets data...", true);
    showMessage("success", "Dashboard refreshed from Google Sheets.");
  } catch (error) {
    setStatus("error", "Refresh failed");
    showMessage("error", error.message);
    clearDashboard();
  } finally {
    setRefreshButtonState(false);
    hideLoading();
  }
}

function clearDashboard() {
  elements.accountTotalBody.innerHTML = '<tr class="table-empty"><td colspan="3">No data loaded.</td></tr>';
  elements.accountPlatformBody.innerHTML = '<div class="empty-state">No data loaded.</div>';
  elements.resourceUtilizationBody.innerHTML = '<tr class="table-empty"><td colspan="4">No data loaded.</td></tr>';
  elements.accountResourceBody.innerHTML = '<div class="empty-state">No data loaded.</div>';
  elements.monthlyTrendChart.innerHTML = '<div class="chart-empty">Trend unavailable.</div>';
  elements.platformDistributionChart.innerHTML = '<div class="chart-empty">Distribution unavailable.</div>';
  elements.billableResourceUtilizationBody.innerHTML = '<tr class="table-empty"><td colspan="4">No data loaded.</td></tr>';
  elements.billableAccountResourceBody.innerHTML = '<div class="empty-state">No data loaded.</div>';
  elements.distributionSummary.innerHTML = '<div class="empty-state">No distribution data loaded.</div>';
}

function updateKpiValue(element, value) {
  element.textContent = value;
}

function renderDashboard() {
  const { data } = state;
  if (!data) {
    return;
  }

  updateKpiValue(elements.totalHours, data.kpis.totalHours.toFixed(1));
  updateKpiValue(elements.workHours, data.kpis.workHours.toFixed(1));
  updateKpiValue(elements.avgHours, data.kpis.avgHoursPerResource.toFixed(1));
  updateKpiValue(elements.activeResources, `${data.kpis.activeResources}`);
  updateKpiValue(elements.leaveHours, data.kpis.leaveHours.toFixed(1));
  updateKpiValue(elements.utilization, `${data.kpis.utilizationRate.toFixed(1)}%`);

  renderAccountTotals(data.accountTotals);
  renderBreakdown(elements.accountPlatformBody, data.accountPlatformBreakdown, "platform");
  renderResourceTotals(elements.resourceUtilizationBody, data.resourceTotals);
  renderBreakdown(elements.accountResourceBody, data.accountResourceBreakdown, "resource");
  renderTrendChart(data.timeseries);
  renderPlatformDistribution(data.platformDistribution);
  renderBillableResourceTotals(data.billableResourceTotals);
  renderBillableBreakdown(data.billableAccountResourceBreakdown);
  renderBillableOverview(data);
  renderDistributionSummary(data.distributionDetails, data.nonBillableResources);
  renderStats(data);
  renderView();
}

function renderView() {
  const isBillable = state.filters.viewType === "billable";
  elements.overviewView.hidden = isBillable;
  elements.billableView.hidden = !isBillable;
}

function renderAccountTotals(rows) {
  if (!rows.length) {
    elements.accountTotalBody.innerHTML = '<tr class="table-empty"><td colspan="3">No account totals available.</td></tr>';
    return;
  }

  const totalHours = rows.reduce((sum, row) => sum + row.hours, 0);
  const html = rows
    .map((row) => {
      const percentage = totalHours ? ((row.hours / totalHours) * 100).toFixed(1) : "0.0";
      return `
        <tr>
          <td>${escapeHtml(row.account)}</td>
          <td>${row.hours.toFixed(2)}</td>
          <td>${percentage}%</td>
        </tr>
      `;
    })
    .join("");

  elements.accountTotalBody.innerHTML = `${html}
    <tr>
      <td><strong>Total</strong></td>
      <td><strong>${totalHours.toFixed(2)}</strong></td>
      <td><strong>100%</strong></td>
    </tr>`;
}

function renderBreakdown(container, data, mode) {
  const accounts = Object.keys(data || {});
  if (!accounts.length) {
    container.innerHTML = '<div class="empty-state">No breakdown available for the current filters.</div>';
    return;
  }

  container.innerHTML = accounts
    .map((account) => {
      const rows = data[account] || [];
      const totalHours = rows.reduce((sum, row) => sum + row.hours, 0);
      const rowHtml = rows
        .map((row) => {
          const percent = totalHours ? ((row.hours / totalHours) * 100).toFixed(1) : "0.0";
          const billableChip = mode === "resource" && row.isBillable ? '<span class="billable-chip">Billable</span>' : "";
          return `
            <tr>
              <td>${escapeHtml(row[mode])}${billableChip}</td>
              <td>${row.hours.toFixed(2)}</td>
              <td>${percent}%</td>
            </tr>
          `;
        })
        .join("");

      return `
        <section class="breakdown-group">
          <h3>${escapeHtml(account)}</h3>
          <table class="sub-table">
            <thead>
              <tr>
                <th>${mode === "platform" ? "Platform" : "Resource"}</th>
                <th>Hours</th>
                <th>%</th>
              </tr>
            </thead>
            <tbody>${rowHtml}</tbody>
          </table>
        </section>
      `;
    })
    .join("");
}

function renderResourceTotals(container, rows) {
  if (!rows.length) {
    container.innerHTML = '<tr class="table-empty"><td colspan="4">No resources available.</td></tr>';
    return;
  }

  container.innerHTML = rows
    .map((row) => `
      <tr>
        <td>${escapeHtml(row.resource)}${row.isBillable ? '<span class="billable-chip">Billable</span>' : ""}</td>
        <td>${row.hours.toFixed(2)}</td>
        <td>${row.workHours.toFixed(2)}</td>
        <td>${row.leaveHours.toFixed(2)}</td>
      </tr>
    `)
    .join("");
}

function renderBillableResourceTotals(rows) {
  if (!rows.length) {
    elements.billableResourceUtilizationBody.innerHTML = '<tr class="table-empty"><td colspan="4">No billable resource data.</td></tr>';
    return;
  }

  elements.billableResourceUtilizationBody.innerHTML = rows
    .map((row) => `
      <tr>
        <td>${escapeHtml(row.resource)}</td>
        <td>${row.hours.toFixed(2)}</td>
        <td>${row.actualHours.toFixed(2)}</td>
        <td>${row.distributedHours.toFixed(2)}</td>
      </tr>
    `)
    .join("");
}

function renderBillableBreakdown(data) {
  const accounts = Object.keys(data || {});
  if (!accounts.length) {
    elements.billableAccountResourceBody.innerHTML = '<div class="empty-state">No billable account breakdown available.</div>';
    return;
  }

  elements.billableAccountResourceBody.innerHTML = accounts
    .map((account) => {
      const rows = data[account] || [];
      return `
        <section class="breakdown-group">
          <h3>${escapeHtml(account)}</h3>
          <table class="sub-table">
            <thead>
              <tr>
                <th>Resource</th>
                <th>Total</th>
                <th>Actual</th>
                <th>Distributed</th>
              </tr>
            </thead>
            <tbody>
              ${rows
                .map((row) => `
                  <tr>
                    <td>${escapeHtml(row.resource)}</td>
                    <td>${row.hours.toFixed(2)}</td>
                    <td>${row.actualHours.toFixed(2)}</td>
                    <td>${row.distributedHours.toFixed(2)}</td>
                  </tr>
                `)
                .join("")}
            </tbody>
          </table>
        </section>
      `;
    })
    .join("");
}

function renderBillableOverview(data) {
  const totalBillableHours = data.billableResourceTotals.reduce((sum, row) => sum + row.hours, 0);
  const averageBillableHours = data.billableResourceTotals.length ? totalBillableHours / data.billableResourceTotals.length : 0;
  elements.billableTotalHours.textContent = totalBillableHours.toFixed(1);
  elements.billableAvgHours.textContent = averageBillableHours.toFixed(1);
  elements.billableResourceList.innerHTML = data.billableResources.map((resource) => `<li>${escapeHtml(resource)}</li>`).join("");
  elements.nonBillableResourceList.innerHTML = data.nonBillableResources.map((resource) => `<li>${escapeHtml(resource)}</li>`).join("");
}

function renderDistributionSummary(details, nonBillableResources) {
  if (!details || details.totalNonBillableHours === 0) {
    elements.distributionSummary.innerHTML = '<div class="empty-state">No non-billable hours to distribute for the current filters.</div>';
    return;
  }

  const perResourceRows = Object.entries(details.resourceDistribution || {});
  const accountRows = Object.entries(details.accountDistribution || {});

  elements.distributionSummary.innerHTML = `
    <div class="distribution-grid">
      <article class="mini-kpi-card">
        <div class="mini-kpi-value">${details.totalNonBillableHours.toFixed(1)}</div>
        <div class="mini-kpi-label">Non-Billable Hours</div>
      </article>
      <article class="mini-kpi-card">
        <div class="mini-kpi-value">${details.billableResourceCount}</div>
        <div class="mini-kpi-label">Billable Targets</div>
      </article>
      <article class="mini-kpi-card">
        <div class="mini-kpi-value">${details.hoursPerResource.toFixed(1)}</div>
        <div class="mini-kpi-label">Avg per Resource</div>
      </article>
    </div>
    <div class="resource-list">
      <h3>Distribution by Resource</h3>
      <ul>
        ${perResourceRows.map(([resource, hours]) => `<li>${escapeHtml(resource)}: ${hours.toFixed(2)}h</li>`).join("")}
      </ul>
    </div>
    <div class="resource-list">
      <h3>Non-Billable Resources Included</h3>
      <ul>
        ${nonBillableResources.map((resource) => `<li>${escapeHtml(resource)}</li>`).join("")}
      </ul>
    </div>
    <div class="resource-list">
      <h3>Account Distribution</h3>
      <ul>
        ${accountRows.map(([account, hours]) => `<li>${escapeHtml(account)}: ${hours.toFixed(2)}h</li>`).join("")}
      </ul>
    </div>
  `;
}

function renderTrendChart(rows) {
  if (!rows.length) {
    elements.monthlyTrendChart.innerHTML = '<div class="chart-empty">No trend data available.</div>';
    return;
  }

  const width = 760;
  const height = 260;
  const padding = 32;
  const maxHours = Math.max(...rows.map((row) => Math.max(row.hours, row.workHours)), 1);
  const xStep = rows.length === 1 ? 0 : (width - padding * 2) / (rows.length - 1);
  const y = (value) => height - padding - (value / maxHours) * (height - padding * 2);
  const totalPoints = rows.map((row, index) => `${padding + index * xStep},${y(row.hours)}`).join(" ");
  const workPoints = rows.map((row, index) => `${padding + index * xStep},${y(row.workHours)}`).join(" ");

  elements.monthlyTrendChart.innerHTML = `
    <svg class="line-chart" viewBox="0 0 ${width} ${height}" preserveAspectRatio="none" aria-label="Monthly trend">
      <line x1="${padding}" y1="${height - padding}" x2="${width - padding}" y2="${height - padding}" stroke="#cfd8dc"></line>
      <polyline fill="none" stroke="#d32f2f" stroke-width="3" points="${totalPoints}"></polyline>
      <polyline fill="none" stroke="#1976d2" stroke-width="3" points="${workPoints}"></polyline>
      ${rows
        .map((row, index) => {
          const x = padding + index * xStep;
          return `
            <circle cx="${x}" cy="${y(row.hours)}" r="4" fill="#d32f2f"></circle>
            <circle cx="${x}" cy="${y(row.workHours)}" r="4" fill="#1976d2"></circle>
            <text x="${x}" y="${height - 10}" text-anchor="middle" font-size="11" fill="#6c757d">${escapeHtml(row.label)}</text>
          `;
        })
        .join("")}
      <text x="${padding}" y="18" fill="#d32f2f" font-size="12">Total Hours</text>
      <text x="${padding + 90}" y="18" fill="#1976d2" font-size="12">Work Hours</text>
    </svg>
  `;
}

function renderPlatformDistribution(rows) {
  if (!rows.length) {
    elements.platformDistributionChart.innerHTML = '<div class="chart-empty">No platform data available.</div>';
    return;
  }

  const maxHours = Math.max(...rows.map((row) => row.hours), 1);
  elements.platformDistributionChart.innerHTML = `
    <div class="bar-list">
      ${rows
        .map(
          (row) => `
            <div class="bar-row">
              <div class="bar-meta">
                <span>${escapeHtml(row.platform)}</span>
                <strong>${row.hours.toFixed(2)}h</strong>
              </div>
              <div class="bar-track">
                <div class="bar-fill blue" style="width: ${(row.hours / maxHours) * 100}%"></div>
              </div>
            </div>
          `
        )
        .join("")}
    </div>
  `;
}

function renderStats(data) {
  elements.lastUpdated.textContent = formatTimestamp(data.timestamp);
  elements.dataRowsCount.textContent = `${data.totalRows}`;
  elements.filteredRowsCount.textContent = `${data.filteredRows}`;
}

async function applyFilters() {
  await loadDashboard("Applying filters...");
}

function resetFilters() {
  state.filters = {
    month: state.config.defaultMonth || "",
    accounts: [...state.config.accounts],
    platforms: [],
    resource: "",
    includeFutureMonths: Boolean(state.config.includeFutureMonths),
    viewType: state.filters.viewType
  };

  elements.includeFutureMonths.checked = state.filters.includeFutureMonths;
  populateMonthOptions();
  elements.accountSearch.value = "";
  elements.platformFilter.selectedIndex = -1;
  elements.resourceFilter.value = "";
  renderAccountCheckboxes("");
  renderPlatformTags();
  loadDashboard("Resetting filters...");
}

async function exportCard(cardType) {
  await exportCsvPayload(cardType, cardType, `Exported ${cardType}.`);
}

async function exportDashboard() {
  await exportCsvPayload("dashboardAll", "dashboard_export", "Exported dashboard snapshot.");
}

async function exportCsvPayload(cardType, filePrefix, successMessage) {
  collectFilters();
  showLoading("Preparing CSV export...");
  try {
    const csv = await fetchText("/api/export", {
      method: "POST",
      headers: {
        "content-type": "application/json"
      },
      body: JSON.stringify({
        filters: state.filters,
        cardType
      })
    });

    const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `${filePrefix}_${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
    showMessage("success", successMessage);
  } catch (error) {
    showMessage("error", error.message);
  } finally {
    hideLoading();
  }
}

function startAutoRefresh() {
  if (state.autoRefreshHandle) {
    clearInterval(state.autoRefreshHandle);
  }

  state.autoRefreshHandle = setInterval(() => {
    loadDashboard("Refreshing live data...");
  }, 60_000);
}

async function init() {
  setupEventListeners();
  setStatus("unknown", "Initializing");
  showLoading("Loading dashboard configuration...");

  try {
    await loadConfig();
    await loadDashboard("Loading live Google Sheets data...");
    startAutoRefresh();
  } catch (error) {
    setStatus("error", "Initialization failed");
    showMessage("error", error.message);
  } finally {
    hideLoading();
  }
}

await init();
