package server

import "sync"

// Hub is a tiny in-memory fan-out for long-poll watchers. It only carries a
// wake signal per user; clients then pull the actual encrypted changes.
type Hub struct {
	mu      sync.Mutex
	waiters map[string]map[chan struct{}]struct{}
}

// NewHub creates an empty Hub.
func NewHub() *Hub {
	return &Hub{waiters: make(map[string]map[chan struct{}]struct{})}
}

// Subscribe registers a wake channel for userID and returns an unsubscribe func.
func (h *Hub) Subscribe(userID string) (chan struct{}, func()) {
	ch := make(chan struct{}, 1)
	h.mu.Lock()
	set := h.waiters[userID]
	if set == nil {
		set = make(map[chan struct{}]struct{})
		h.waiters[userID] = set
	}
	set[ch] = struct{}{}
	h.mu.Unlock()
	return ch, func() {
		h.mu.Lock()
		if s := h.waiters[userID]; s != nil {
			delete(s, ch)
			if len(s) == 0 {
				delete(h.waiters, userID)
			}
		}
		h.mu.Unlock()
	}
}

// Notify wakes every watcher of userID without blocking.
func (h *Hub) Notify(userID string) {
	h.mu.Lock()
	set := h.waiters[userID]
	chs := make([]chan struct{}, 0, len(set))
	for ch := range set {
		chs = append(chs, ch)
	}
	h.mu.Unlock()
	for _, ch := range chs {
		select {
		case ch <- struct{}{}:
		default:
		}
	}
}
