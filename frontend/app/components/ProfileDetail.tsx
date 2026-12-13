import * as React from "react";
import type { ReactNode, SyntheticEvent } from "react";
import { useCallback, useEffect, useState } from "react";
import { useNavigate, useParams, useLocation, Link, useFetcher, useActionData } from "react-router";
import {
    Edit as EditIcon,
    Save as SaveIcon,
    Close as CloseIcon,
    Flag as FlagIcon
} from '@mui/icons-material';
import Skeleton from "react-loading-skeleton";
import {
    Tabs,
    Tab,
    Box,
    Avatar,
    Button,
    Container,
    Grid,
    Card,
    CardContent,
    TextField,
    Typography,
    SxProps,
    Theme,
    IconButton,
    Dialog,
    DialogTitle,
    DialogContent,
    Select,
    MenuItem,
    FormControl,
    InputLabel,
    Tooltip
} from '@mui/material';

import { MESSAGES } from "../constants/Constants";
import BlogPostsTab from "./BlogPostsTab";
import ProfileImage from "./ProfileImage";
import api from '../utils/api';
import { updateAccount } from '../utils/account-client';
import type { User, Follow } from '../types/user';

interface TabPanelProps {
    children?: ReactNode;
    value: number;
    index: number;
}

interface ReportReason {
    id: number;
    name: string;
}

interface ProfileDetailProps {
    initialUser: User;
    authenticatedUser: User | null;
    reportReasons?: ReportReason[];
}

interface BioResponse {
    bio: string;
}

const TabPanel: React.FC<TabPanelProps> = ({ children, value, index, ...other }) => {
    return (
        <div
            role="tabpanel"
            hidden={value !== index}
            id={`simple-tabpanel-${index}`}
            aria-labelledby={`simple-tab-${index}`}
            {...other}
        >
            {value === index && (
                <Box sx={{ p: 3 }}>
                    {children}
                </Box>
            )}
        </div>
    );
};

const a11yProps = (index: number) => {
    return {
        id: `simple-tab-${index}`,
        'aria-controls': `simple-tabpanel-${index}`,
    };
};

const ProfileDetail: React.FC<ProfileDetailProps> = ({ initialUser, authenticatedUser, reportReasons = [] }) => {
    const { username } = useParams();
    const navigate = useNavigate();
    const location = useLocation();
    const fetcher = useFetcher();
    const actionData = useActionData() as { success?: boolean; error?: string; report?: any } | undefined;
    const [loading] = useState<boolean>(false);

    const [activeTab, setActiveTab] = useState<number>(0);
    const [profile, setProfile] = useState<User>(initialUser);
    const [bio, setBio] = useState<string>('');
    const [isFollowing, setIsFollowing] = useState<boolean>(false);
    const [followers, setFollowers] = useState<Follow[]>([]);
    const [following, setFollowing] = useState<Follow[]>([]);

    const isOwner = authenticatedUser?.username === username;
    const isAuthenticated = !!authenticatedUser;

    const [isEditingBio, setIsEditingBio] = useState<boolean>(false);
    const [bioInput, setBioInput] = useState<string>('');
    
    // Report dialog state
    const [reportDialogOpen, setReportDialogOpen] = useState(false);
    const [selectedReason, setSelectedReason] = useState('');
    const [reportDescription, setReportDescription] = useState('');

    // Reset state when username changes
    useEffect(() => {
        setProfile(initialUser);
        setIsFollowing(false);
        setBio('');
        setBioInput('');
        setIsEditingBio(false);
        setFollowers([]);
        setFollowing([]);
    }, [initialUser]);

    const fetchBio = useCallback(async () => {
        if (!username) return;
        try {
            const response = await api.get<BioResponse>(`/users/${username}/bio/`);
            setBio(response.data.bio || '');
            setBioInput(response.data.bio || '');
        } catch (error) {
            console.error('Error fetching bio:', error);
        }
    }, [username]);

    const fetchAuthenticatedData = useCallback(async () => {
        if (!authenticatedUser || !username) return;

        try {
            const followResponse = await api.get(`/users/${authenticatedUser.username}/follows/${username}/`);
            setIsFollowing(followResponse.status === 200);
        } catch {
            setIsFollowing(false);
        }
    }, [authenticatedUser, username]);

    const handleImageChange = async (newImageUrl: string | null) => {
        setProfile(prev => ({
            ...prev,
            image: newImageUrl
        }));
    };

    const fetchFollows = useCallback(async () => {
        if (!username) return;
        
        try {
            const [followersRes, followingRes] = await Promise.all([
                api.get<Follow[]>(`/users/${username}/followers/`),
                api.get<Follow[]>(`/users/${username}/following/`)
            ]);
            
            // Update to handle direct array responses
            setFollowers(followersRes.data || []);
            setFollowing(followingRes.data || []);
        } catch (error) {
            console.error('Error fetching follows:', error);
            setFollowers([]);
            setFollowing([]);
        }
    }, [username]);

    const handleEditBio = () => {
        setBioInput(bio);
        setIsEditingBio(true);
    };

    const handleSaveBio = async () => {
        if (!username) return;
        
        try {
            await updateAccount({ intent: 'bio', bio: bioInput });
            setBio(bioInput);
            setIsEditingBio(false);
        } catch (error) {
            console.error('Error updating bio:', error);
        }
    };

    const handleCancelBioEdit = () => {
        setBioInput(bio);
        setIsEditingBio(false);
    };

    const handleOpenReportDialog = () => {
        setReportDialogOpen(true);
    };

    const handleCloseReportDialog = () => {
        setReportDialogOpen(false);
        setSelectedReason('');
        setReportDescription('');
    };

    const handleSubmitReport = () => {
        if (!selectedReason) return;

        const formData = new FormData();
        formData.append('_action', 'reportUser');
        formData.append('reason', selectedReason);
        formData.append('description', reportDescription.trim());

        fetcher.submit(formData, { method: 'post' });
        handleCloseReportDialog();
    };

    // Handle action responses
    useEffect(() => {
        if (actionData?.error) {
            console.error('🔍 DEBUG: Action error:', actionData.error);
            // You can add toast notification here
        } else if (actionData?.success && actionData?.report) {
            console.log('🔍 DEBUG: User reported successfully:', actionData);
            // You can add success toast notification here
        }
    }, [actionData]);

    useEffect(() => {
        fetchAuthenticatedData();
        fetchBio();
        fetchFollows();
    }, [username, fetchAuthenticatedData, fetchBio, fetchFollows]);

    useEffect(() => {
        const hash = location.hash.replace('#', '');
        if (hash === 'posts') setActiveTab(0);
        else if (hash === 'followers') setActiveTab(1);
        else if (hash === 'following') setActiveTab(2);
    }, [location]);

    const handleFollowToggle = async () => {
        if (!authenticatedUser || !username) {
            navigate("/login", {state: {reason: MESSAGES.REDIRECT.FOLLOW_USER}});
            return;
        }
        try {
            if (isFollowing) {
                await api.delete(`/users/${authenticatedUser.username}/follows/${username}/`);
                setIsFollowing(false);
            } else {
                await api.post(`/users/${authenticatedUser.username}/follows/${username}/`);
                setIsFollowing(true);
            }
            // Refresh follows after toggling
            await fetchFollows();
        } catch (error) {
            console.error('Error toggling follow:', error);
        }
    };

    const handleChange = (_event: SyntheticEvent, newValue: number) => {
        setActiveTab(newValue);
        const tabNames = ['posts', 'followers', 'following'];
        navigate(`#${tabNames[newValue]}`, { replace: true });
    };

    const formatDate = (date: string) => {
        return new Date(date).toLocaleDateString("en-US", {
            month: "short",
            day: "numeric",
            year: "numeric",
            timeZone: "UTC"
        });
    };

    const avatarSx: SxProps<Theme> = { width: 50, height: 50, marginRight: 2 };
    const userLinkSx: SxProps<Theme> = { 
        display: 'flex', 
        alignItems: 'center', 
        textDecoration: 'none', 
        color: 'inherit'
    };

    return (
        <Container maxWidth="lg">
            <Card sx={{ mb: 4, mt: 2 }}>
                <CardContent>
                    <Grid container spacing={3}>
                        <Grid size={{ xs: 12, md: 4 }} sx={{ display: 'flex', flexDirection: 'column', alignItems: 'center' }}>
                            {loading ? (
                                <Skeleton circle width={200} height={200} />
                            ) : (
                                <ProfileImage
                                    imageSrc={profile.image}
                                    username={username || ''}
                                    width={200}
                                    height={200}
                                    showOptions={isOwner}
                                    onImageChange={handleImageChange}
                                />
                            )}
                        </Grid>
                        <Grid size={{ xs: 12, md: 8 }}>
                            <Box sx={{ display: 'flex', alignItems: 'center', mb: 2 }}>
                                <Typography variant="h4" component="h1" sx={{ mr: 2 }}>
                                    {loading ? <Skeleton width={200} /> : profile.username}
                                </Typography>
                                {!loading && !isOwner && isAuthenticated && (
                                    <Button
                                        variant="contained"
                                        color={isFollowing ? "secondary" : "primary"}
                                        onClick={handleFollowToggle}
                                        sx={{ minWidth: 100, mr: 1 }}
                                    >
                                        {isFollowing ? 'Unfollow' : 'Follow'}
                                    </Button>
                                )}
                                {!loading && isAuthenticated && (
                                    <Tooltip title={isOwner ? "You can't report yourself" : "Report user"}>
                                        <span>
                                            <IconButton
                                                onClick={isOwner ? undefined : handleOpenReportDialog}
                                                disabled={isOwner}
                                                aria-label="Report user"
                                                sx={isOwner ? {
                                                    color: 'action.disabled',
                                                    cursor: 'not-allowed'
                                                } : { color: 'warning.main' }}
                                            >
                                                <FlagIcon />
                                            </IconButton>
                                        </span>
                                    </Tooltip>
                                )}
                            </Box>
                            <Box sx={{ mb: 2 }}>
                                {loading ? (
                                    <Skeleton count={3} />
                                ) : (
                                    <>
                                        {isEditingBio ? (
                                            <Box sx={{ display: 'flex', alignItems: 'flex-start', gap: 1 }}>
                                                <TextField
                                                    fullWidth
                                                    multiline
                                                    rows={3}
                                                    value={bioInput}
                                                    onChange={(e) => setBioInput(e.target.value)}
                                                    variant="outlined"
                                                    inputProps={{
                                                        maxLength: 256
                                                    }}
                                                    helperText={`${bioInput.length}/256 characters`}
                                                />
                                                <Button
                                                    onClick={handleSaveBio}
                                                    variant="contained"
                                                    color="primary"
                                                    startIcon={<SaveIcon />}
                                                >
                                                    Save
                                                </Button>
                                                <Button
                                                    onClick={handleCancelBioEdit}
                                                    variant="outlined"
                                                    color="secondary"
                                                    startIcon={<CloseIcon />}
                                                >
                                                    Cancel
                                                </Button>
                                            </Box>
                                        ) : (
                                            <Box sx={{ display: 'flex', alignItems: 'flex-start', gap: 1 }}>
                                                <Typography>
                                                    {bio || `Hello, my name is ${profile.username} 👋`}
                                                </Typography>
                                                {isOwner && (
                                                    <Button
                                                        onClick={handleEditBio}
                                                        variant="outlined"
                                                        size="small"
                                                        startIcon={<EditIcon />}
                                                    >
                                                        Edit Bio
                                                    </Button>
                                                )}
                                            </Box>
                                        )}
                                    </>
                                )}
                            </Box>
                            <Box sx={{ display: 'flex', alignItems: 'center', mb: 2 }}>
                                <Typography variant="body1" sx={{ mr: 2 }}>
                                    Member since {formatDate(profile.date_joined)}
                                </Typography>
                            </Box>
                        </Grid>
                    </Grid>
                </CardContent>
            </Card>
            <Box sx={{ width: '100%' }}>
                <Box sx={{ borderBottom: 1, borderColor: 'divider' }}>
                    <Tabs
                        value={activeTab}
                        onChange={handleChange}
                        variant="scrollable"
                        scrollButtons="auto"
                        aria-label="profile tabs"
                    >
                        <Tab label="Posts" {...a11yProps(0)} href="#posts" />
                        <Tab label={`Followers (${followers.length})`} {...a11yProps(1)} href="#followers" />
                        <Tab label={`Following (${following.length})`} {...a11yProps(2)} href="#following" />
                    </Tabs>
                </Box>
                <TabPanel value={activeTab} index={0}>
                    <BlogPostsTab username={username || ''} />
                </TabPanel>
                <TabPanel value={activeTab} index={1}>
                    {followers.length > 0 ? (
                        followers.map((follow, index) => (
                            <Card key={`${follow.follower}-${index}`} sx={{ mb: 2 }}>
                                <CardContent>
                                    <Link 
                                        to={`/users/${follow.follower}`} 
                                        style={userLinkSx as React.CSSProperties}
                                    >
                                        <Avatar
                                            src={follow.follower_image || undefined}
                                            alt={follow.follower}
                                            sx={avatarSx}
                                        />
                                        <Typography variant="body1" sx={{ fontWeight: 'bold' }}>
                                            {follow.follower}
                                        </Typography>
                                    </Link>
                                </CardContent>
                            </Card>
                        ))
                    ) : (
                        <Typography variant="body1" sx={{ textAlign: 'center', mt: 2 }}>
                            No followers yet
                        </Typography>
                    )}
                </TabPanel>
                <TabPanel value={activeTab} index={2}>
                    {following.length > 0 ? (
                        following.map((follow, index) => (
                            <Card key={`${follow.following}-${index}`} sx={{ mb: 2 }}>
                                <CardContent>
                                    <Link 
                                        to={`/users/${follow.following}`} 
                                        style={userLinkSx as React.CSSProperties}
                                    >
                                        <Avatar
                                            src={follow.following_image || undefined}
                                            alt={follow.following}
                                            sx={avatarSx}
                                        />
                                        <Typography variant="body1" sx={{ fontWeight: 'bold' }}>
                                            {follow.following}
                                        </Typography>
                                    </Link>
                                </CardContent>
                            </Card>
                        ))
                    ) : (
                        <Typography variant="body1" sx={{ textAlign: 'center', mt: 2 }}>
                            Not following anyone yet
                        </Typography>
                    )}
                </TabPanel>
            </Box>

            {/* Report Dialog */}
            <Dialog open={reportDialogOpen} onClose={handleCloseReportDialog}>
                <DialogTitle>Report User</DialogTitle>
                <DialogContent>
                    <FormControl fullWidth sx={{ mt: 2 }}>
                        <InputLabel>Reason</InputLabel>
                        <Select
                            value={selectedReason}
                            onChange={(e) => setSelectedReason(e.target.value)}
                            label="Reason"
                        >
                            {reportReasons.map((reason) => (
                                <MenuItem key={reason.id} value={reason.id}>
                                    {reason.name}
                                </MenuItem>
                            ))}
                        </Select>
                    </FormControl>
                    <TextField
                        fullWidth
                        multiline
                        rows={3}
                        label="Additional Details (Optional)"
                        value={reportDescription}
                        onChange={(e) => setReportDescription(e.target.value)}
                        sx={{ mt: 2 }}
                    />
                    <Box sx={{ mt: 2, display: 'flex', justifyContent: 'flex-end' }}>
                        <Button onClick={handleCloseReportDialog} sx={{ mr: 1 }}>
                            Cancel
                        </Button>
                        <Button
                            variant="contained"
                            onClick={handleSubmitReport}
                            disabled={!selectedReason}
                        >
                            Submit Report
                        </Button>
                    </Box>
                </DialogContent>
            </Dialog>
        </Container>
    );
};

export default ProfileDetail;
