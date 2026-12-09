// BaitQuest Player client-side application (contract v0.1)
(function () {
  let activeAttempt = null;
  let activeMission = null;
  const currentResponses = {};

  const views = {
    select: document.getElementById("missionSelectView"),
    gameplay: document.getElementById("gameplayView"),
    completion: document.getElementById("completionView"),
  };

  function switchView(viewName) {
    Object.keys(views).forEach((v) => {
      views[v].style.display = v === viewName ? "block" : "none";
    });
  }

  function updateScore(score) {
    const pill = document.getElementById("scoreDisplay");
    const val = document.getElementById("scoreValue");
    pill.style.display = "block";
    val.textContent = Math.round(score);
  }

  async function loadMissions() {
    const listEl = document.getElementById("missionList");
    try {
      const res = await fetch("/api/missions");
      if (!res.ok) throw new Error("Failed to load missions");
      const data = await res.json();
      listEl.innerHTML = "";

      if (!data.missions || data.missions.length === 0) {
        listEl.innerHTML = "<p>No missions currently available.</p>";
        return;
      }

      data.missions.forEach((m) => {
        const card = document.createElement("div");
        card.className = "mission-card";
        card.innerHTML = `
          <div>
            <h3 class="card-title">${escapeHtml(m.title)}</h3>
            <p class="card-desc">${escapeHtml(m.description || "")}</p>
            <div class="card-meta">
              <span>⏱ ${m.estimated_minutes || 5} mins</span> • 
              <span>Ver: ${escapeHtml(m.version)}</span>
            </div>
          </div>
          <button class="btn btn-primary start-btn" data-id="${escapeHtml(m.id)}">Start Mission</button>
        `;
        listEl.appendChild(card);
      });

      document.querySelectorAll(".start-btn").forEach((btn) => {
        btn.addEventListener("click", () => startMission(btn.dataset.id));
      });
    } catch (err) {
      listEl.innerHTML = `<p class="error">Error loading missions: ${escapeHtml(err.message)}</p>`;
    }
  }

  async function startMission(missionId) {
    try {
      const res = await fetch(`/api/missions/${missionId}/attempts`, { method: "POST" });
      if (!res.ok) throw new Error("Could not start mission attempt");
      activeAttempt = await res.json();
      activeMission = activeAttempt.mission;

      document.getElementById("activeMissionTitle").textContent = activeMission.title;
      document.getElementById("missionBadge").textContent = `Mission • ${activeMission.version}`;
      updateScore(activeAttempt.raw_score || 0);

      renderCurrentScene();
      switchView("gameplay");
    } catch (err) {
      alert("Failed to start mission: " + err.message);
    }
  }

  function renderCurrentScene() {
    const scenes = activeMission.scenes || [];
    const currentScene = scenes.find((s) => s.id === activeAttempt.current_scene_id) || scenes[0];

    document.getElementById("sceneTitle").textContent = currentScene.title;
    document.getElementById("sceneBody").textContent = currentScene.body || "";

    const assetContainer = document.getElementById("assetContainer");
    const sceneAsset = document.getElementById("sceneAsset");
    const assetId = currentScene.asset_id || (currentScene.interactions && currentScene.interactions[0]?.asset_id);

    if (assetId) {
      const attemptParam = activeAttempt && activeAttempt.attempt_id ? `?attempt_id=${encodeURIComponent(activeAttempt.attempt_id)}` : "";
      sceneAsset.src = `/api/missions/${activeMission.id}/assets/${assetId}${attemptParam}`;
      assetContainer.style.display = "block";
    } else {
      assetContainer.style.display = "none";
    }

    const container = document.getElementById("interactionsContainer");
    container.innerHTML = "";

    const interactions = currentScene.interactions || [];
    interactions.forEach((intDef) => {
      const block = createInteractionBlock(intDef);
      container.appendChild(block);
    });
  }

  function createInteractionBlock(intDef) {
    const block = document.createElement("div");
    block.className = "interaction-block";
    block.id = `int-block-${intDef.id}`;

    const promptEl = document.createElement("h4");
    promptEl.className = "interaction-prompt";
    promptEl.textContent = intDef.prompt;
    block.appendChild(promptEl);

    // Check if already answered
    const answered = activeAttempt.answered_interactions && activeAttempt.answered_interactions[intDef.id];
    if (answered) {
      renderFeedbackBanner(block, answered);
      return block;
    }

    if (intDef.type === "inspect" || intDef.type === "hotspot") {
      const hotspots = intDef.hotspots || [];
      const grid = document.createElement("div");
      grid.className = "hotspot-options-grid";
      currentResponses[intDef.id] = new Set();

      hotspots.forEach((h) => {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "hotspot-btn";
        btn.innerHTML = `<span class="icon">🔍</span> ${escapeHtml(h.label)}`;
        btn.addEventListener("click", () => {
          if (currentResponses[intDef.id].has(h.id)) {
            currentResponses[intDef.id].delete(h.id);
            btn.classList.remove("selected");
          } else {
            currentResponses[intDef.id].add(h.id);
            btn.classList.add("selected");
          }
        });
        grid.appendChild(btn);
      });
      block.appendChild(grid);

      const submitBtn = document.createElement("button");
      submitBtn.className = "btn btn-primary";
      submitBtn.textContent = "Confirm Findings";
      submitBtn.addEventListener("click", () => {
        const payload = intDef.type === "inspect"
          ? { evidence_ids: Array.from(currentResponses[intDef.id]) }
          : { hotspot_ids: Array.from(currentResponses[intDef.id]) };
        submitResponse(intDef.id, payload, block);
      });
      block.appendChild(submitBtn);

    } else if (intDef.type === "single_choice") {
      const options = intDef.options || [];
      const list = document.createElement("div");
      list.className = "radio-options-list";
      let chosen = null;

      options.forEach((opt) => {
        const label = document.createElement("label");
        label.className = "radio-option-label";
        label.innerHTML = `
          <input type="radio" name="opt-${intDef.id}" value="${escapeHtml(opt.id)}">
          <span>${escapeHtml(opt.label)}</span>
        `;
        const radio = label.querySelector("input");
        radio.addEventListener("change", () => { chosen = opt.id; });
        list.appendChild(label);
      });
      block.appendChild(list);

      const submitBtn = document.createElement("button");
      submitBtn.className = "btn btn-primary";
      submitBtn.textContent = "Submit Decision";
      submitBtn.addEventListener("click", () => {
        if (!chosen) {
          alert("Please select one of the options.");
          return;
        }
        submitResponse(intDef.id, { option_id: chosen }, block);
      });
      block.appendChild(submitBtn);

    } else if (intDef.type === "drag_and_drop") {
      const items = intDef.items || [];
      const zones = intDef.zones || [];
      const layout = document.createElement("div");
      layout.className = "classification-layout";

      currentResponses[intDef.id] = {};

      items.forEach((item) => {
        const card = document.createElement("div");
        card.className = "dnd-card";
        card.innerHTML = `<p class="dnd-card-title">${escapeHtml(item.label)}</p>`;

        const zoneSelect = document.createElement("div");
        zoneSelect.className = "dnd-zone-select";

        zones.forEach((z) => {
          const zBtn = document.createElement("button");
          zBtn.type = "button";
          zBtn.className = "zone-choice-btn";
          zBtn.textContent = z.label;
          zBtn.addEventListener("click", () => {
            currentResponses[intDef.id][item.id] = z.id;
            zoneSelect.querySelectorAll(".zone-choice-btn").forEach((b) => b.classList.remove("active"));
            zBtn.classList.add("active");
          });
          zoneSelect.appendChild(zBtn);
        });

        card.appendChild(zoneSelect);
        layout.appendChild(card);
      });
      block.appendChild(layout);

      const submitBtn = document.createElement("button");
      submitBtn.className = "btn btn-primary";
      submitBtn.textContent = "Submit Classifications";
      submitBtn.addEventListener("click", () => {
        const mappedCount = Object.keys(currentResponses[intDef.id]).length;
        if (mappedCount < items.length) {
          alert("Please classify all items before submitting.");
          return;
        }
        submitResponse(intDef.id, { item_zone_map: currentResponses[intDef.id] }, block);
      });
      block.appendChild(submitBtn);
    }

    return block;
  }

  async function submitResponse(interactionId, payload, blockEl) {
    try {
      const idempotencyKey = `sub-${activeAttempt.attempt_id}-${interactionId}`;
      const res = await fetch(`/api/attempts/${activeAttempt.attempt_id}/interactions/${interactionId}/submit`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Idempotency-Key": idempotencyKey,
        },
        body: JSON.stringify({ response: payload, idempotency_key: idempotencyKey }),
      });

      if (!res.ok) {
        const errData = await res.json().catch(() => ({ detail: "Submission failed" }));
        throw new Error(errData.detail || "Submission failed");
      }

      const result = await res.json();
      updateScore(result.raw_score);

      // Disable inputs in this block and show feedback
      blockEl.querySelectorAll("button, input").forEach((el) => { el.disabled = true; });
      renderFeedbackBanner(blockEl, result);

      // Refresh full attempt state
      const stateRes = await fetch(`/api/attempts/${activeAttempt.attempt_id}`);
      activeAttempt = await stateRes.json();

      if (activeAttempt.status === "completed") {
        setTimeout(showCompletion, 1200);
      }
    } catch (err) {
      alert("Submission error: " + err.message);
    }
  }

  function renderFeedbackBanner(blockEl, result) {
    const existing = blockEl.querySelector(".feedback-banner");
    if (existing) existing.remove();

    const banner = document.createElement("div");
    let cls = "incorrect";
    let icon = "⚠️";
    if (result.is_correct) {
      cls = "correct";
      icon = "✅";
    } else if (result.is_partial) {
      cls = "partial";
      icon = "ℹ️";
    }
    banner.className = `feedback-banner ${cls}`;
    banner.innerHTML = `<strong>${icon} ${result.feedback}</strong> <span style="margin-left:8px; opacity:0.8;">(+${result.score_awarded} pts)</span>`;
    blockEl.appendChild(banner);
  }

  function showCompletion() {
    document.getElementById("finalRawScore").textContent = Math.round(activeAttempt.raw_score);
    document.getElementById("finalNormScore").textContent = `${Math.round(activeAttempt.normalized_score)}%`;
    document.getElementById("completionSummary").textContent = `You have completed "${activeMission.title}".`;

    const objList = document.getElementById("completionObjectives");
    objList.innerHTML = "";
    (activeMission.learning_objectives || []).forEach((obj) => {
      const li = document.createElement("li");
      li.textContent = obj;
      objList.appendChild(li);
    });

    switchView("completion");
  }

  function escapeHtml(str) {
    const div = document.createElement("div");
    div.textContent = str;
    return div.innerHTML;
  }

  document.getElementById("abortBtn").addEventListener("click", () => {
    if (confirm("Are you sure you want to exit this mission?")) {
      switchView("select");
      document.getElementById("scoreDisplay").style.display = "none";
      loadMissions();
    }
  });

  document.getElementById("returnSelectBtn").addEventListener("click", () => {
    switchView("select");
    document.getElementById("scoreDisplay").style.display = "none";
    loadMissions();
  });

  // Init
  loadMissions();
})();
