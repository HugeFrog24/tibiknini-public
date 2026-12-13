import asyncio
import json
from contextlib import suppress

from channels.db import database_sync_to_async
from channels.generic.websocket import AsyncWebsocketConsumer
from django.apps import apps
from django.conf import settings
from django.utils import timezone

from api.authentication import AuthBridgeUnavailable, resolve_better_auth_cookie


class PresenceConsumer(AsyncWebsocketConsumer):
    async def connect(self):
        # Accept the WebSocket connection
        await self.accept()

        # Store the channel name and user
        self.user = self.scope["user"]

        # Handle authentication
        if not self.user.is_authenticated:
            # Close connection if user is not authenticated
            await self.close(code=4001)
            return

        self.session_cookie = dict(self.scope.get("headers", [])).get(b"cookie", b"").decode("latin1")
        self.session_watch_task = None

        # Update user presence
        await self.update_user_presence(True, self.channel_name)

        # Add this channel to the group for broadcasting presence updates
        await self.channel_layer.group_add("presence", self.channel_name)

        if settings.BETTER_AUTH_CUTOVER:
            self.session_watch_task = asyncio.create_task(self.watch_session())

        # Broadcast the user's online status to all connected clients
        await self.channel_layer.group_send(
            "presence",
            {"type": "presence_update", "user_id": self.user.id, "status": "online"},
        )

    async def disconnect(self, close_code):
        watch_task = getattr(self, "session_watch_task", None)
        if watch_task is not None:
            watch_task.cancel()
            with suppress(asyncio.CancelledError):
                await watch_task
        if hasattr(self, "user") and self.user.is_authenticated:
            await self.update_user_presence(False, "")

            # Remove this channel from the group
            await self.channel_layer.group_discard("presence", self.channel_name)

            # Broadcast the user's offline status
            await self.channel_layer.group_send(
                "presence",
                {
                    "type": "presence_update",
                    "user_id": self.user.id,
                    "status": "offline",
                },
            )

    async def receive(self, text_data):
        if settings.BETTER_AUTH_CUTOVER and not await self.session_is_valid():
            await self.close(code=4001)
            return
        try:
            data = json.loads(text_data)
            if data.get("type") == "authenticate":
                # Handle authentication if needed
                # The token validation is already handled by Django Channels authentication
                pass
            # Handle other message types if needed
        except json.JSONDecodeError:
            await self.close(code=4000)

    async def presence_update(self, event):
        if settings.BETTER_AUTH_CUTOVER and not await self.session_is_valid():
            await self.close(code=4001)
            return
        # Send presence update to WebSocket
        await self.send(text_data=json.dumps(event))

    async def watch_session(self):
        while True:
            await asyncio.sleep(settings.PRESENCE_AUTH_RECHECK_SECONDS)
            if not await self.session_is_valid():
                await self.close(code=4001)
                return

    @database_sync_to_async
    def session_is_valid(self):
        try:
            user = resolve_better_auth_cookie(self.session_cookie)
        except AuthBridgeUnavailable:
            return False
        return user is not None and user.pk == self.user.pk

    @database_sync_to_async
    def update_user_presence(self, is_online, channel_name):
        UserPresence = apps.get_model("presence", "UserPresence")
        values = {"is_online": is_online, "channel_name": channel_name, "last_seen": timezone.now()}
        if is_online:
            UserPresence.objects.update_or_create(user_id=self.user.pk, defaults=values)
        else:
            UserPresence.objects.filter(user_id=self.user.pk).update(**values)
